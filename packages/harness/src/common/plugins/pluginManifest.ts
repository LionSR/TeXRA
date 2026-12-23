// Reads the plugin formats other agents already publish: the Claude Code
// plugin manifest (`.claude-plugin/plugin.json`) and the Codex plugin
// manifest (`.codex-plugin/plugin.json`), with the conventional component
// locations beside them (`skills/`, `commands/`, `agents/`, `.mcp.json`),
// the programs a plugin carries for this harness (`programs/`,
// `./pluginPrograms`) and its native entry (`harness.mjs`, `./nativeEntry`).
// The harness defines no manifest of its own. Each file is validated with a
// schema here, at the boundary; fields the harness does not read are
// stripped. The marketplace files that list plugins are read by
// `./marketplace`.

// Node imports
import * as path from 'node:path';

// Third-party imports
import {
  Effect,
  FileSystem,
  Predicate,
  Record as EffectRecord,
  Result,
  Schema,
  SchemaGetter,
} from 'effect';

// Local imports - common
import {
  SKILL_FILE_NAME,
  SkillNameSchema,
  type InstalledPlugin,
} from '@shared/schemas';
import {
  MCP_NAME_SEPARATOR,
  MCP_SERVER_NAME_MAX_LENGTH,
} from '@shared/tools/toolDisplayName';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { meansAbsent, pathExists } from '@utils/files/fsEntryExists';
import { isPathWithin, relativeWithin } from '@utils/core/pathCore';
import { formatWordList } from '@utils/text/stringUtils';

// Local imports - this module's neighbours
import {
  configuredHooks,
  HooksConfigSchema,
  type ConfiguredHook,
} from './hookConfig';
import { readNativeEntry, type NativeEntry } from './nativeEntry';
import { readPluginPrograms, type PluginPrograms } from './pluginPrograms';
import {
  parseMcpServers,
  ServerNameSchema,
  type McpServerConfig,
} from './mcpServers';

/** A failure reading, installing or loading a plugin or rendering its
 *  prompt. The message is for the user. */
export class PluginError extends Schema.TaggedError<PluginError>()(
  'PluginError',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

/** What the user asked for cannot be done as asked: a source, a name or a
 *  plugin selection to correct, not a failure of the plugin or of git. */
export class PluginRequestError extends Schema.TaggedError<PluginRequestError>()(
  'PluginRequestError',
  {
    message: Schema.String,
  },
) {}

export const failPlugin = (message: string) =>
  Effect.fail(new PluginError({ message }));

/** A component path field: one relative path or several, read as a list. */
export const ComponentPathsSchema = Schema.Union([
  Schema.String,
  Schema.Array(Schema.String),
]).pipe(
  Schema.decodeTo(Schema.Array(Schema.String), {
    decode: SchemaGetter.transform((paths) => [paths].flat()),
    encode: SchemaGetter.passthroughSubtype(),
  }),
);

/**
 * The manifest fields the harness reads. The Claude Code and Codex manifests
 * agree on these, so one schema reads both. `mcpServers` is a path, several, or
 * the servers inline; the fields after it are read only to classify them.
 */
const PluginManifestSchema = Schema.Struct({
  name: Schema.String,
  version: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  skills: Schema.optional(ComponentPathsSchema),
  commands: Schema.optional(ComponentPathsSchema),
  agents: Schema.optional(ComponentPathsSchema),
  mcpServers: Schema.optional(
    Schema.Union([
      ComponentPathsSchema,
      Schema.Record(Schema.String, Schema.Unknown),
    ]),
  ),
  hooks: Schema.optional(
    Schema.Union([
      ComponentPathsSchema,
      Schema.Record(Schema.String, Schema.Unknown),
    ]),
  ),
  lspServers: Schema.optional(Schema.Unknown),
  outputStyles: Schema.optional(Schema.Unknown),
  apps: Schema.optional(Schema.Unknown),
});
type PluginManifest = typeof PluginManifestSchema.Type;

/** The name the plugin `plugin`'s MCP server `server` runs under, so its
 *  tools read `mcp__plugin_<plugin>_<server>__<tool>` and never meet a
 *  server of the user's own config or of another plugin. */
export const pluginServerName = (plugin: string, server: string): string =>
  `plugin_${plugin}_${server}`;

export const PLUGIN_MANIFEST_FILES = Object.freeze([
  path.join('.claude-plugin', 'plugin.json'),
  path.join('.codex-plugin', 'plugin.json'),
] as const);

/** A `.mcp.json` file: the servers under `mcpServers`, or the map itself. */
const McpFileSchema = Schema.Record(Schema.String, Schema.Unknown);

/**
 * Components that run code the harness does not run yet: LSP servers. A
 * plugin with one is refused. Hooks run out of process (`./pluginHooks`).
 */
const CODE_COMPONENTS = [
  { label: 'LSP servers', field: 'lspServers', files: ['.lsp.json'] },
] as const;

/** Data components the harness does not load. They are reported, never read. */
const IGNORED_COMPONENTS = [
  { label: 'output styles', field: 'outputStyles', files: ['output-styles'] },
  { label: 'apps', field: 'apps', files: ['.app.json'] },
] as const;

/** A file or state-store failure, as a plugin error the user reads. */
export const ioError = (error: { readonly message: string }) =>
  new PluginError({ message: error.message });

/** Whether `target` is there (a link followed), as a plugin read asks. */
const exists = (target: string) =>
  FileSystem.FileSystem.use((fs) => pathExists(fs, target)).pipe(
    Effect.mapError(ioError),
  );

/**
 * What `JSON.parse` rejected, without the file's text. V8 quotes an excerpt
 * of the source in double quotes, and an MCP server config holds credentials, so
 * the message is cut at its first double quote before anything else reads
 * it; one with no position is cut at its first single quote too, which
 * quotes a source character.
 */
function jsonSyntaxError(error: unknown): string {
  const kind = toErrorMessage(error)
    .replace(/".*/s, '')
    .replace(/[,\s]+$/, '');
  return /at position \d+/.test(kind)
    ? kind
    : kind.replace(/'.*/s, '').replace(/[,\s]+$/, '') || 'Unexpected content';
}

/** Read and validate one JSON file, or `undefined` when it is absent. */
export const readJsonFile = Effect.fn('readJsonFile')(function* <T>(
  file: string,
  schema: Schema.Codec<T, unknown>,
) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(file).pipe(
    Effect.catchIf(meansAbsent, () => Effect.void),
    Effect.mapError(ioError),
  );
  if (text === undefined) return undefined;
  const json = yield* Effect.try({
    try: (): unknown => JSON.parse(text),
    catch: (error) =>
      new PluginError({
        message: `${file} is not valid JSON: ${jsonSyntaxError(error)}`,
      }),
  });
  return yield* Schema.decodeUnknownEffect(schema)(json).pipe(
    Effect.mapError(
      (error) =>
        new PluginError({
          message: `${file} does not match the expected shape: ${error.message}`,
        }),
    ),
  );
});

/**
 * Whether the plugin at `root` ships what is at `target`, so its digest
 * covers it: it lies inside `root` and in no `.git` directory, whose name
 * some file systems find in any case. Both are real paths.
 */
export const shipsPath = (root: string, target: string): boolean =>
  relativeWithin(root, target)
    ?.split('/')
    .every((segment) => segment.toLowerCase() !== '.git') ?? false;

/**
 * Resolve a path a plugin declares against the directory it is relative to,
 * refusing any that could leave what it ships: absolute paths, `..` segments
 * that climb out, a `.git` directory, and symlinks to either. `undefined`
 * when it does not exist.
 */
export const containedPath = Effect.fn('containedPath')(function* (
  root: string,
  declared: string,
) {
  const resolved = path.resolve(root, declared);
  if (path.isAbsolute(declared) || !isPathWithin(root, resolved)) {
    return yield* failPlugin(
      `Plugin path "${declared}" points outside the plugin directory ${root}.`,
    );
  }
  if (!(yield* exists(resolved))) return undefined;
  const fs = yield* FileSystem.FileSystem;
  const [realRoot, realResolved] = yield* Effect.all(
    [fs.realPath(root), fs.realPath(resolved)],
    { concurrency: 2 },
  ).pipe(Effect.mapError(ioError));
  if (!shipsPath(realRoot, realResolved)) {
    return yield* failPlugin(
      `Plugin path "${declared}" resolves to ${realResolved}, which is outside the plugin directory ${root} or in its .git directory.`,
    );
  }
  return resolved;
});

/** What stands in for a missing manifest: a name and skill paths. */
type PluginFallback = Pick<
  PluginManifest,
  'name' | 'version' | 'description' | 'skills'
>;

/** One plugin read from its directory, before anything is recorded. */
export interface ResolvedPlugin {
  readonly name: string;
  readonly version?: string;
  readonly description?: string;
  /** Skill roots relative to the plugin directory. */
  readonly skills: readonly string[];
  /** Command files (`*.md`) relative to the plugin directory. */
  readonly commands: readonly string[];
  /** Agent files (`*.md`) relative to the plugin directory. */
  readonly agents: readonly string[];
  /** Its programs (`programs/<name>.js`), each read from its text and never
   *  run, and one line for each program file that is not loaded. */
  readonly programs: PluginPrograms;
  /** Its native entry (`harness.mjs`), read from its text and never run
   *  here: the code that, once trusted, runs inside the process. A file
   *  that declares nothing readable is not loaded, and said in
   *  `warnings`. */
  readonly native: NativeEntry | null;
  /** Its stdio MCP servers, `${CLAUDE_PLUGIN_ROOT}` expanded, each run in
   *  the plugin directory under the name `plugin_<plugin>_<server>`. */
  readonly mcpServers: readonly McpServerConfig[];
  /** Its command hooks the harness runs, and one line for each configured
   *  hook or event it does not run. */
  readonly hooks: {
    readonly hooks: readonly ConfiguredHook[];
    readonly unsupported: readonly string[];
  };
  /** Labels of the code components the harness refuses (LSP servers). */
  readonly code: readonly string[];
  /** Labels of the data components the harness does not load. */
  readonly ignored: readonly string[];
  /** MCP server entries that were skipped, and a native entry that is not
   *  loaded, and why. */
  readonly warnings: readonly string[];
}

/** The plugin manifests present in `dir`, Claude Code's first. */
export function readPluginManifests(dir: string) {
  return Effect.forEach(
    PLUGIN_MANIFEST_FILES,
    (file) => readJsonFile(path.join(dir, file), PluginManifestSchema),
    { concurrency: 'unbounded' },
  ).pipe(Effect.map((found) => found.filter(Predicate.isNotUndefined)));
}

/**
 * Read each place a component is at, once and in order: its conventional
 * location when there is one and it is present, then each path the
 * manifests declare, which must exist (`missing` says it does not).
 */
const readComponent = Effect.fn('readComponent')(function* <A, E, R>(
  dir: string,
  conventional: string | undefined,
  declared: readonly string[],
  missing: (declared: string) => string,
  read: (resolved: string) => Effect.Effect<A, E, R>,
) {
  const seen = new Set<string>();
  const found: A[] = [];
  for (const [index, candidate] of [conventional, ...declared].entries()) {
    if (candidate === undefined) continue;
    const resolved = yield* containedPath(dir, candidate);
    if (resolved === undefined) {
      if (index === 0) continue;
      return yield* failPlugin(missing(candidate));
    }
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    found.push(yield* read(resolved));
  }
  return found;
});

const isPaths = Schema.is(Schema.Array(Schema.String));

/** The paths and the inline objects the manifests declare under `field`. */
const declaredUnder = (
  manifests: readonly PluginManifest[],
  field: 'mcpServers' | 'hooks',
) => {
  const paths: string[] = [];
  const inline: Readonly<Record<string, unknown>>[] = [];
  for (const manifest of manifests) {
    const entry = manifest[field];
    if (entry === undefined) continue;
    if (isPaths(entry)) paths.push(...entry);
    else inline.push(entry);
  }
  return { paths, inline };
};

/**
 * The `*.md` files a component names: its conventional directory when
 * present plus every path the manifests declare (a file, or a directory
 * whose top-level `*.md` files count), relative to `dir`.
 */
const markdownFiles = Effect.fn('markdownFiles')(function* (
  dir: string,
  conventional: string,
  declared: readonly string[],
) {
  const fs = yield* FileSystem.FileSystem;
  const found = yield* readComponent(
    dir,
    conventional,
    declared,
    (candidate) =>
      `The plugin at ${dir} declares "${candidate}", which does not exist.`,
    Effect.fnUntraced(function* (resolved: string) {
      const stat = yield* fs.stat(resolved).pipe(Effect.mapError(ioError));
      const entries =
        stat.type === 'Directory'
          ? (yield* fs.readDirectory(resolved).pipe(Effect.mapError(ioError)))
              .filter((name) => name.endsWith('.md'))
              .toSorted()
              .map((name) => path.join(resolved, name))
          : [resolved];
      // Every entry is checked together; the first failure in listing order
      // is the one reported.
      const checked = yield* Effect.all(
        entries.map((entry) => containedPath(dir, path.relative(dir, entry))),
        { concurrency: 16, mode: 'result' },
      );
      return (yield* Effect.fromResult(Result.all(checked))).flatMap((file) =>
        file === undefined ? [] : [path.relative(dir, file)],
      );
    }),
  );
  return [...new Set(found.flat())];
});

/** Replace `${CLAUDE_PLUGIN_ROOT}` with the plugin directory as written: a
 *  `$$` or `$&` in the path is not a replacement pattern. */
const expandRoot = (dir: string, value: string) =>
  value.replaceAll('${CLAUDE_PLUGIN_ROOT}', () => dir);

/**
 * The stdio MCP servers a plugin declares, inline in its manifest or in the
 * files it names, else in `.mcp.json` when present; each file holds its
 * servers under `mcpServers` or as the whole object.
 */
const mcpServersOf = Effect.fn('mcpServersOf')(function* (
  dir: string,
  name: string,
  manifests: PluginManifest[],
) {
  const { paths, inline } = declaredUnder(manifests, 'mcpServers');
  const maps = [
    ...inline.map((servers) => ({ where: `the manifest of ${name}`, servers })),
    ...(yield* readComponent(
      dir,
      manifests.some((manifest) => manifest.mcpServers !== undefined)
        ? undefined
        : '.mcp.json',
      paths,
      (file) =>
        `Plugin ${name} declares MCP servers in "${file}", which does not exist.`,
      (resolved) =>
        Effect.map(readJsonFile(resolved, McpFileSchema), (read) => {
          const json = read ?? {};
          const inner = Schema.decodeUnknownResult(McpFileSchema)(
            json.mcpServers,
          );
          return {
            where: resolved,
            servers: Result.getOrElse(inner, () => json),
          };
        }),
    )),
  ];
  const servers = new Map<string, McpServerConfig>();
  const warnings: string[] = [];
  for (const { where, servers: map } of maps) {
    const parsed = parseMcpServers(where, map);
    warnings.push(...parsed.warnings);
    for (const server of parsed.servers) {
      const serverName = pluginServerName(name, server.name);
      // A name valid on its own can still put the separator in the composed
      // one (`_db` gives `plugin_<plugin>__db`), and its tools' names would
      // then split at the wrong place and name a server that does not exist.
      if (serverName.includes(MCP_NAME_SEPARATOR)) {
        warnings.push(
          `MCP server "${server.name}" in ${where} is skipped: a plugin's server name must not start with "_".`,
        );
        continue;
      }
      // A longer one loses the separator after it when a long tool name is
      // cut to fit, and that tool no longer parses as the server's.
      if (serverName.length > MCP_SERVER_NAME_MAX_LENGTH) {
        warnings.push(
          `MCP server "${server.name}" in ${where} is skipped: its name as ${serverName} is longer than ${MCP_SERVER_NAME_MAX_LENGTH} characters, which leaves its tools no room in a tool name.`,
        );
        continue;
      }
      if (servers.has(serverName))
        return yield* failPlugin(
          `Plugin ${name} declares ${serverName} twice.`,
        );
      servers.set(serverName, {
        name: serverName,
        command: expandRoot(dir, server.command),
        args: server.args.map((arg) => expandRoot(dir, arg)),
        env: EffectRecord.map(server.env, (value) => expandRoot(dir, value)),
        cwd: dir,
      });
    }
  }
  return { servers: [...servers.values()], warnings };
});

/** The conventional hooks file, read when present. */
const HOOKS_FILE = path.join('hooks', 'hooks.json');

/**
 * The hooks a plugin configures: `hooks/hooks.json` when present, plus each
 * path or inline object its manifests declare under `hooks` (an inline
 * object holds the events under `hooks`, or is the events map itself).
 */
const hooksOf = Effect.fn('hooksOf')(function* (
  dir: string,
  name: string,
  manifests: PluginManifest[],
) {
  const { paths, inline } = declaredUnder(manifests, 'hooks');
  const hooks: ConfiguredHook[] = [];
  const unsupported: string[] = [];
  // Handlers whose `if` the harness does not evaluate: they run on every
  // call their matcher matches (which the trust listing describes), and
  // the departure from the plugin's own configuration is warned once.
  const unevaluated: string[] = [];
  const add = (source: string, config: typeof HooksConfigSchema.Type) => {
    const found = configuredHooks(source, config);
    hooks.push(...found.hooks);
    unsupported.push(...found.unsupported);
    for (const [event, groups] of Object.entries(config.hooks))
      for (const group of groups)
        for (const handler of group.hooks)
          if (handler.if !== undefined)
            unevaluated.push(`${event} if ${handler.if}`);
  };
  const files = yield* readComponent(
    dir,
    HOOKS_FILE,
    paths,
    (file) =>
      `Plugin ${name} declares hooks in "${file}", which does not exist.`,
    (resolved) =>
      Effect.map(readJsonFile(resolved, HooksConfigSchema), (config) => ({
        source: path.relative(dir, resolved),
        config,
      })),
  );
  for (const { source, config } of files)
    if (config !== undefined) add(source, config);
  for (const entry of inline) {
    const config = Schema.decodeUnknownResult(HooksConfigSchema)(
      'hooks' in entry ? entry : { hooks: entry },
    );
    if (!Result.isSuccess(config))
      return yield* failPlugin(
        `The manifest of ${name} declares hooks that do not match the Claude Code hooks configuration: ${config.failure.message}`,
      );
    add('manifest', config.success);
  }
  if (unevaluated.length > 0)
    yield* Effect.logWarning(
      `Plugin ${name}: hook \`if\` conditions are not evaluated, so these hooks run on every call their matcher matches: ${unevaluated.join('; ')}`,
    );
  return { hooks, unsupported };
});

/** The labels of `components` that `dir` contains, by field or file. */
function presentComponents(
  dir: string,
  manifests: readonly PluginManifest[],
  components: readonly {
    readonly label: string;
    readonly field: keyof PluginManifest;
    readonly files: readonly string[];
  }[],
) {
  return Effect.filter(
    components,
    (component) =>
      manifests.some((manifest) => manifest[component.field] !== undefined)
        ? Effect.succeed(true)
        : Effect.map(
            Effect.forEach(
              component.files,
              (file) => exists(path.join(dir, file)),
              { concurrency: 'unbounded' },
            ),
            (found) => found.some(Boolean),
          ),
    { concurrency: 'unbounded' },
  ).pipe(Effect.map((found) => found.map((component) => component.label)));
}

/**
 * Read the plugin in `dir`: its skill roots (the conventional `skills/`
 * directory when present plus every declared path), command and agent files,
 * programs, MCP servers, and the components it carries that the harness does not load.
 * `fallback` stands in for a manifest when the directory has none: the
 * marketplace entry, as a non-strict Claude Code marketplace allows, or on a
 * reread the plugin's own record. `installedAs` is the name an installed
 * plugin is recorded under; without it, the plugin takes its manifest's.
 */
export const readPlugin = Effect.fn('readPlugin')(function* (
  dir: string,
  fallback?: PluginFallback,
  installedAs?: string,
) {
  const found = yield* readPluginManifests(dir);
  const manifests: PluginFallback[] = [...found];
  if (manifests.length === 0 && fallback) manifests.push(fallback);
  const primary = manifests[0];
  if (!primary) {
    return yield* failPlugin(
      `No plugin manifest in ${dir}: expected ${formatWordList(PLUGIN_MANIFEST_FILES, 'or')}.`,
    );
  }
  const name = Schema.decodeUnknownResult(SkillNameSchema)(
    installedAs ?? primary.name,
  );
  if (!Result.isSuccess(name)) {
    return yield* failPlugin(
      `Plugin name "${primary.name}" is not usable: ${name.failure.message}.`,
    );
  }
  // A plugin's MCP servers are named plugin_<plugin>_<server>: the plugin
  // name must fit a server name on its own.
  if (!Schema.is(ServerNameSchema)(name.success)) {
    return yield* failPlugin(
      `Plugin name "${name.success}" is too long: use at most 32 characters.`,
    );
  }
  // The components are read at once and taken in order, so the failure
  // reported is the first a sequential read would meet. Hooks, which
  // warn, are read only once the parts before them have succeeded.
  const parts = yield* Effect.all(
    {
      skills: readComponent(
        dir,
        'skills',
        manifests.flatMap((source) => source.skills ?? []),
        (candidate) =>
          `Plugin ${name.success} declares skills at "${candidate}", which does not exist.`,
        (resolved) => Effect.succeed(path.relative(dir, resolved) || '.'),
      ),
      mcp: mcpServersOf(dir, name.success, found),
      commands: markdownFiles(
        dir,
        'commands',
        found.flatMap((manifest) => manifest.commands ?? []),
      ),
      agents: markdownFiles(
        dir,
        'agents',
        found.flatMap((manifest) => manifest.agents ?? []),
      ),
      programs: readPluginPrograms(dir, name.success),
      native: readNativeEntry(dir, name.success),
      code: presentComponents(dir, found, CODE_COMPONENTS),
      ignored: presentComponents(dir, found, IGNORED_COMPONENTS),
    },
    { concurrency: 'unbounded', mode: 'result' },
  );
  const mcp = yield* Effect.fromResult(parts.mcp);
  const native = yield* Effect.fromResult(parts.native);
  return {
    name: name.success,
    version: primary.version,
    description: primary.description,
    skills: yield* Effect.fromResult(parts.skills),
    commands: yield* Effect.fromResult(parts.commands),
    agents: yield* Effect.fromResult(parts.agents),
    programs: yield* Effect.fromResult(parts.programs),
    native: native.entry,
    mcpServers: mcp.servers,
    hooks: yield* hooksOf(dir, name.success, found),
    code: yield* Effect.fromResult(parts.code),
    ignored: yield* Effect.fromResult(parts.ignored),
    warnings: [...mcp.warnings, ...native.warnings],
  } satisfies ResolvedPlugin;
});

/**
 * Read an installed plugin as it is now. Everything it contributes is named
 * by its record, whose name was checked as unique and unreserved when it was
 * installed: a manifest renamed since then renames nothing.
 */
export const readInstalledPlugin = (record: InstalledPlugin) =>
  readPlugin(record.path, record, record.name);

/** Count the skill directories (`<name>/SKILL.md`) under one skill root; an
 *  entry that is not a directory has no `SKILL.md` under it. */
export function countSkills(root: string) {
  return FileSystem.FileSystem.use((fs) => fs.readDirectory(root)).pipe(
    Effect.mapError(ioError),
    Effect.flatMap((names) =>
      Effect.filter(
        names,
        (name) => exists(path.join(root, name, SKILL_FILE_NAME)),
        { concurrency: 8 },
      ),
    ),
    Effect.map((found) => found.length),
  );
}
