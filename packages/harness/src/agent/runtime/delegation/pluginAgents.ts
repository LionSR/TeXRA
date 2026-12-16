/**
 * The agents installed plugins contribute: Claude Code subagent files
 * (`agents/<name>.md`, YAML frontmatter with `name`, `description` and
 * `tools`, the body its system prompt), named `<plugin>:<name>`: what the
 * `subagent` tool starts by name. The harness defines no agent format of its
 * own; each file is read here, at the boundary, and nowhere else.
 */
// Node imports
import * as path from 'node:path';

// Third-party imports
import {
  Array as Arr,
  Cache,
  Effect,
  FileSystem,
  Predicate,
  Result,
  Schema,
} from 'effect';

// Local imports - common
import {
  enabledPluginSources,
  type LoadablePlugin,
} from '@common/plugins/pluginTrust';
import { readFrontmatter } from '@common/parsing/frontmatterFence';
import {
  CLAUDE_COUNTERPART_TOOLS,
  harnessToolOfClaudeTool,
} from '@tools/claudeTools';
import { withLogChannel } from '@logger/effectLog';
import type { SettingsStores } from '@shared/config/settings';
import { qualifiedName, splitQualifiedName, ToolError } from '@shared/schemas';
import { MCP_TOOL_PREFIX } from '@shared/tools/toolDisplayName';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { readNormalizedFile } from '@utils/files/fsDurability';

/** An installed plugin's agent, as its file gives it. */
interface PluginAgent {
  /** `<plugin>:<name>`. */
  readonly name: string;
  readonly description?: string;
  readonly system: string;
  /** The tools it names; absent when it names none and takes the
   *  counterparts of Claude Code's own tools instead. */
  readonly tools?: readonly string[];
}

const AGENT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u;

/** A subagent's frontmatter; `tools` is a comma-separated list or a list. */
const SubagentFrontmatterSchema = Schema.Struct({
  name: Schema.optional(Schema.Trim.check(Schema.isPattern(AGENT_NAME))),
  description: Schema.optional(Schema.String),
  tools: Schema.optional(
    Schema.Union([Schema.String, Schema.Array(Schema.String)]),
  ),
});

/** Read the subagent file `file` of plugin `plugin`: the agent,
 *  and the tools it names that the harness has no counterpart for. */
const readPluginAgent = Effect.fn('pluginAgents.read')(function* (
  file: string,
  plugin: string,
) {
  const content = yield* readNormalizedFile(
    yield* FileSystem.FileSystem,
    file,
  ).pipe(
    Effect.mapError((error) => new ToolError(error.message, { cause: error })),
  );
  const read = readFrontmatter(content);
  if (read.kind !== 'ok')
    return yield* new ToolError(
      `${file} must start with YAML frontmatter (---).`,
    );
  const parsed = Result.flatMap(
    read.frontmatter,
    Schema.decodeUnknownResult(SubagentFrontmatterSchema),
  );
  if (Result.isFailure(parsed))
    return yield* new ToolError(`${file}: ${toErrorMessage(parsed.failure)}`);
  const systemPrompt = read.body;
  if (!systemPrompt)
    return yield* new ToolError(`${file} has no system prompt.`);
  const declared =
    parsed.success.tools === undefined
      ? undefined
      : [parsed.success.tools]
          .flat()
          .flatMap((entry) => entry.split(','))
          .map((entry) => entry.trim())
          .filter(Boolean);
  const mapped = (declared ?? []).map((tool) =>
    tool.startsWith(MCP_TOOL_PREFIX) ? tool : harnessToolOfClaudeTool(tool),
  );
  // Naming only tools the harness lacks must not read as naming none, which
  // would widen the agent to everything it inherits.
  if (
    declared !== undefined &&
    declared.length > 0 &&
    mapped.every((t) => t === undefined)
  )
    return yield* new ToolError(
      `${file} names only tools this build does not have (${declared.join(', ')}).`,
    );
  // A file that gives no name is named by its file, under the rule a given
  // name is held to.
  const name = parsed.success.name ?? path.basename(file, '.md');
  if (!AGENT_NAME.test(name))
    return yield* new ToolError(
      `${file}: an agent's name is letters, digits, "_" and "-", starting with a letter or digit; give it one as \`name\` in the frontmatter.`,
    );
  const entry: PluginAgent = {
    name: qualifiedName(plugin, name),
    description: parsed.success.description,
    system: systemPrompt,
    ...(declared === undefined || declared.length === 0
      ? {}
      : { tools: [...new Set(mapped.filter(Predicate.isNotUndefined))] }),
  };
  return {
    entry,
    dropped: (declared ?? []).filter((_, index) => mapped[index] === undefined),
  };
});

/**
 * The agents of `loadable`, installed plugins that load (enabled, and
 * trusted as they are), and the files that did not read: no entry, logged,
 * and returned so a launch that misses one names why. A tool a file names
 * that the harness has no counterpart for is dropped and logged.
 */
export const pluginAgentsOf = Effect.fn('pluginAgents.of')(function* (
  loadable: readonly LoadablePlugin[],
) {
  const entries: PluginAgent[] = [];
  const issues: { readonly path: string; readonly message: string }[] = [];
  // The files are read concurrently, then recorded in their listed order.
  const reads = yield* Effect.forEach(
    loadable.flatMap(({ record, plugin }) =>
      plugin.agents.map((relative) => ({
        file: path.join(record.path, relative),
        pluginName: record.name,
      })),
    ),
    ({ file, pluginName }) =>
      Effect.map(Effect.result(readPluginAgent(file, pluginName)), (read) => ({
        file,
        read,
      })),
    { concurrency: 8 },
  );
  for (const { file, read } of reads) {
    if (Result.isFailure(read)) {
      yield* Effect.logWarning(
        `Plugin agent ${file} is not loaded: ${read.failure.message}`,
      ).pipe(withLogChannel('pluginAgents'));
      issues.push({ path: file, message: read.failure.message });
      continue;
    }
    const { entry, dropped } = read.success;
    if (dropped.length > 0)
      yield* Effect.logWarning(
        `Agent ${entry.name} names tools this build does not have, which it is not offered: ${dropped.join(', ')}.`,
      ).pipe(withLogChannel('pluginAgents'));
    entries.push(entry);
  }
  return { entries, issues };
});

/**
 * The installed plugin's agent `name` (`<plugin>:<name>`) as a launch runs
 * it: its plugin loads now, and its system text and tools are read from its
 * file, with the scope the child's config records (`toolScope`). One that
 * names its tools gets exactly those. One that names none inherits, as a
 * Claude Code subagent does: the counterparts of the standard file, shell
 * and web tools, and the injected and installed plugins' tools at each of
 * its steps, wherever it runs.
 */
export const pluginAgent = Effect.fn('pluginAgent')(function* (
  name: string,
  stores: Pick<SettingsStores, 'globalState'>,
) {
  const qualified = splitQualifiedName(name);
  if (qualified === undefined)
    return yield* new ToolError(
      `'${name}' is not an installed plugin's agent (those are named <plugin>:<name>). Write the child with \`system\` and \`tools\` instead.`,
    );
  // Agent names belong to the installed record, even when the plugin's
  // manifest has been renamed. Only a miss needs the other plugins for
  // the list of available agents. Keep this lookup's results for that
  // list so that it reports exactly what the launch read.
  const enabled = yield* enabledPluginSources(stores);
  if ('issue' in enabled)
    yield* Effect.logWarning(enabled.issue).pipe(
      withLogChannel('pluginAgents'),
    );
  const { sources } = enabled;
  const agents = yield* Cache.make({
    capacity: sources.length,
    lookup: Effect.fnUntraced(function* ({ load }: (typeof sources)[number]) {
      const loaded = yield* load;
      if (Result.isFailure(loaded)) return Result.fail(loaded.failure.reason);
      return Result.succeed(yield* pluginAgentsOf([loaded.success]));
    }),
  });
  const inspect = (plugins: typeof sources) =>
    Effect.forEach(plugins, (source) => Cache.get(agents, source), {
      concurrency: 4,
    }).pipe(Effect.map(Arr.separate));
  const { plugin } = qualified;
  const [owners, withheld] = yield* inspect(
    sources.filter((source) => source.name === plugin),
  );
  if (owners.length === 0) {
    return yield* new ToolError(
      `Agent ${name} does not run: ${
        withheld[0] ?? `plugin ${plugin} is not installed or not enabled.`
      }`,
    );
  }
  const entry = owners
    .flatMap(({ entries }) => entries)
    .find((agent) => agent.name === name);
  if (entry === undefined) {
    const [all] = yield* inspect(sources);
    const entries = all.flatMap(({ entries }) => entries);
    const issue = all
      .flatMap(({ issues }) => issues)
      .find(({ path: file }) => file.endsWith(`${qualified.name}.md`));
    return yield* new ToolError(
      `Unknown agent '${name}'${issue ? ` (${issue.message})` : ''}. Available: ${entries.map((agent) => agent.name).join(', ') || 'none'}`,
    );
  }
  return {
    name: entry.name,
    system: entry.system,
    tools: entry.tools ?? CLAUDE_COUNTERPART_TOOLS,
    toolScope:
      entry.tools === undefined ? ('topLevel' as const) : ('declared' as const),
  };
});
