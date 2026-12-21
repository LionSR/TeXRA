/**
 * Native plugins: the `Plugin` an installed plugin's native entry
 * (`harness.mjs`, `@common/plugins/nativeEntry`) returns, loaded once per
 * process for each installed plugin enabled and trusted at its digest then:
 * trusting, enabling, disabling or editing one later takes effect at the
 * next process start.
 *
 * The entry runs on this process's own `effect` and harness: its default
 * export is a function the harness calls with both ({@link NativePluginHost}),
 * so the tags, layers and fibers it builds are the host's own, whether the
 * host is bundled or not; Node never resolves `effect` from the plugin's
 * folder. Each is imported once per process, when the plugin catalog first
 * loads (`toolCatalogLayer`), from a copy of its plugin made then
 * (`copyPlugin`): the code that runs is the files that were trusted,
 * whatever is written to the plugin's folder afterwards, so the entry's
 * `import.meta.url` names its copy. This process's copies go when the
 * catalog's scope closes.
 *
 * The returned value is checked at this boundary: its shape, its id (its
 * installed plugin's name), that it contributes exactly what its header's
 * `provides` declared to the trust review, and that it asks for nothing a
 * native plugin may not have: row kinds (a store reads them when it opens and
 * the rows outlive the plugin), a switch or a dependency probe (its switch
 * is its installed plugin's enable) and injected tools (its tools reach the
 * runs that take installed plugins' tools). A module that fails any of it, or throws, is withheld with the
 * reason; it never fails a step or another plugin.
 *
 * The host, not the module, decides how its tools run ({@link hostRun}):
 * every call asks under the session's approval policy, as an MCP server's
 * tool does (`@tools/mcp/mcpServer`), whatever the tool's own definition
 * declares about approval, concurrency or scripts.
 */
// Node imports
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

// Third-party imports
import {
  Array as Arr,
  Cause,
  Clock,
  Config,
  Context,
  Data,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Equal,
  Exit,
  Fiber,
  FileSystem,
  Function as Fn,
  HashMap,
  HashSet,
  Layer,
  Option,
  Order,
  Predicate,
  PubSub,
  Queue,
  Record,
  Redacted,
  Ref,
  Result,
  Schedule,
  Schema,
  Scope,
  Stream,
  String as Str,
  Struct,
  SubscriptionRef,
} from 'effect';

// Local imports
import {
  NAMED_KINDS,
  namedContribution,
  NATIVE_ENTRY_FILE,
  SINGLE_KINDS,
  type NativeEntry,
} from '@common/plugins/nativeEntry';
import { copyPlugin } from '@common/plugins/pluginDigest';
import { PluginError } from '@common/plugins/pluginManifest';
import type { LoadablePlugin } from '@common/plugins/pluginTrust';
import { withLogChannel } from '@logger/effectLog';
import { installedPluginId } from '@common/plugins/pluginTrust';
import type { PluginToolServices } from '@agent/runtime/ToolServices';
import type { ToolResult } from '@shared/schemas';
import { findStorageWriteError } from '@shared/session/runHistory';
import { toolEntry } from '@tools/catalogEntries';
import { declarationOf } from '@tools/codemode/declarations';
import { failedCall, logCrash } from '@tools/core/result';
import type { ITool } from '@tools/core/ToolTypes';
import type { Plugin } from '@tools/plugins';
import * as plugins from '@tools/pluginSurface';
import { thirdPartyTool } from '@tools/thirdPartyTool';
import type { NativePlugin } from '@tools/toolTable';
import { ensureError } from '@utils/errors/errorMessage';
import { removeBestEffort } from '@utils/files/removeBestEffort';
import { processRunning } from '@utils/system/platformPaths';

/**
 * The modules of `effect` a native entry is handed, as this process loaded
 * them: those a plugin's tools, layers and programs are written with. A
 * fixed list, not the whole package: handing every module would keep all
 * of `effect` in every host's bundle, most of it nothing else uses.
 */
const EFFECT = Object.freeze({
  Array: Arr,
  Cause,
  Clock,
  Config,
  Context,
  Data,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Equal,
  Exit,
  Fiber,
  Function: Fn,
  HashMap,
  HashSet,
  Layer,
  Option,
  Order,
  Predicate,
  PubSub,
  Queue,
  Record,
  Redacted,
  Ref,
  Result,
  Schedule,
  Schema,
  Scope,
  Stream,
  String: Str,
  Struct,
  SubscriptionRef,
});

/** What a native entry's default export is called with: this process's
 *  plugin authoring surface and the modules of its `effect` a plugin is
 *  written with. */
export interface NativePluginHost {
  /** `@texra-ai/worldline/plugins`, as this process loaded it. */
  readonly plugins: typeof plugins;
  /** `effect`'s authoring modules, as this process loaded them: `Effect`,
   *  `Context`, `Layer`, `Schema`, `Stream`, `Scope` and the data and
   *  concurrency modules beside them, by their `effect` names. */
  readonly effect: typeof EFFECT;
}

/** A native entry module (`harness.mjs`): its default export returns the
 *  plugin, written with `harness.plugins.definePlugin`. */
export interface NativeEntryModule {
  readonly default: (harness: NativePluginHost) => Plugin;
}

const HOST: NativePluginHost = Object.freeze({ plugins, effect: EFFECT });

/** The native code of the plugin `id` is not loaded, for `reason`:
 *  whether its import, its value, the table's check or its layers refused
 *  it. */
export const notLoaded = (
  id: string,
  reason: string,
  cause?: unknown,
): PluginError => {
  // A layer can fail both on startup and while releasing its resources.
  // ensureError squashes a Cause to one error. The step needs both messages.
  const detail = Cause.isCause(cause)
    ? Cause.prettyErrors(cause)
        .map((error) => error.message)
        .join('. ')
    : cause === undefined
      ? ''
      : ensureError(cause).message;
  return new PluginError({
    message: `The native code of ${id} is not loaded: ${reason}${detail ? `: ${detail}` : ''}`,
    ...(cause === undefined ? {} : { cause }),
  });
};

// External values the harness only checks the kind of: a layer, a function.
const LayerValue = Schema.declare((value): value is Layer.Layer<never> =>
  Layer.isLayer(value),
);
const FunctionValue = Schema.declare(Predicate.isFunction);

/** The shape a native entry's plugin is checked against. Decoding only
 *  checks it: the plugin loaded is the value the module returned. */
const NativeShape = Schema.Struct({
  id: Schema.String,
  tools: Schema.optional(
    Schema.Array(
      Schema.Struct({
        definition: Schema.Struct({
          name: Schema.String,
          description: Schema.String,
        }),
        call: FunctionValue,
      }),
    ),
  ),
  processLayer: Schema.optional(LayerValue),
  sessionLayer: Schema.optional(LayerValue),
  prompt: Schema.optional(FunctionValue),
  scriptModules: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  programs: Schema.optional(
    Schema.Record(
      Schema.String,
      Schema.Struct({
        description: Schema.String,
        tools: Schema.Array(Schema.String),
        outputs: Schema.optional(Schema.Array(Schema.String)),
      }),
    ),
  ),
  requires: Schema.optional(Schema.Array(Schema.String)),
});

/** What a native plugin may not declare, and why, by field. */
const REFUSED_FIELDS = {
  externalTools:
    'it exports tools to external agents, which only listed plugins can do',
  externalAgents:
    'it registers external agents, which a native entry cannot declare in provides',
  factKinds:
    'it declares row kinds, which a store reads when it opens and which outlive the plugin',
  retiredFactKinds:
    'it declares retired row kinds, which a store reads when it opens',
  toggle:
    'it declares a switch; a native plugin is switched by enabling or disabling its installed plugin',
  availability:
    'it declares a dependency probe, which runs outside any step; a native plugin checks what it needs in its tools',
  injectedWhen:
    'it declares injected tools; its tools reach every run that takes the installed plugins’ tools',
} as const;

/** The names a plugin has of each named kind. */
const NAMED = {
  tool: (plugin) =>
    (plugin.tools ?? []).map(({ definition }) => definition.name),
  program: (plugin) => Object.keys(plugin.programs ?? {}),
  module: (plugin) => Object.keys(plugin.scriptModules ?? {}),
} satisfies Record<
  keyof typeof NAMED_KINDS,
  (plugin: Plugin) => readonly string[]
>;

/** What a plugin contributes, in `provides` words. */
const contributions = (plugin: Plugin): readonly string[] => [
  ...Struct.keys(NAMED).flatMap((word) =>
    NAMED[word](plugin).map((name) => namedContribution(word, name)),
  ),
  ...Struct.keys(SINGLE_KINDS).filter((word) => plugin[word] !== undefined),
];

/**
 * The tool `tool` of the native plugin `name` as the host runs it: the
 * gate and deadline an MCP server's tool gets (`@tools/thirdPartyTool`).
 * Each call is a command the loop's one guard puts to the session's
 * approval policy, every call is a barrier, and it is not a script
 * function. Kept from the definition: its contract, whether a repeat is
 * safe, the host capability it needs and the paths it writes, which only
 * narrow what it may do. However its call ends but by interruption or a
 * store rejection (an error result, a failure, a defect, a throw outside any
 * effect, the deadline), it ends that call alone, with an error that names
 * the plugin.
 */
const hostRun = (
  name: string,
  tool: ITool<Error, PluginToolServices>,
): ITool<Error, PluginToolServices> => {
  const { definition, hostCapability } = tool;
  const what = `${definition.name} of plugin ${name}`;
  const failed = (message: string): ToolResult => ({
    status: 'error',
    error: `${what} failed: ${message}`,
  });
  return thirdPartyTool(
    what,
    (input) => `plugin ${name} ${definition.name} ${JSON.stringify(input)}`,
    {
      definition,
      ...(hostCapability !== undefined && { hostCapability }),
      call: (input) =>
        Effect.gen(function* () {
          const exit = yield* Effect.exit(
            Effect.suspend(() => tool.call(input)),
          );
          if (Exit.isSuccess(exit)) {
            const result = exit.value;
            return result.status === 'error'
              ? { ...result, ...failed(result.error) }
              : result;
          }
          const { cause } = exit;
          if (
            Exit.hasInterrupts(exit) ||
            findStorageWriteError(cause) !== undefined
          )
            return yield* exit;
          const error = Result.getOrUndefined(Cause.findError(cause));
          const defect = Cause.findDefect(cause);
          if (Result.isFailure(defect))
            return error === undefined
              ? yield* exit
              : failedCall(`${what} failed: `, error);

          yield* logCrash(what, defect.success);
          return failed(error?.message ?? ensureError(defect.success).message);
        }),
    },
  );
};

/** `value` as the plugin `source`'s native entry may return it, or why
 *  not. */
/**
 * Why a native tool's definition cannot be offered, or `undefined`. A step
 * converts its input schema and renders its return type, and either
 * conversion throwing would fail every launch once the plugin's layers had
 * started, so the import runs both first.
 */
const unreadableDefinition = (
  plugin: string,
  tool: NonNullable<Plugin['tools']>[number],
): string | undefined => {
  const { definition } = tool;
  // As the command guard reads it: a null `parameters` is none.
  if (!definition.schema && !definition.parameters)
    return 'declares neither a schema nor parameters';
  try {
    toolEntry(plugin, tool, '');
    declarationOf(definition, true);
    return undefined;
  } catch (cause) {
    return `has a schema that cannot be shown: ${ensureError(cause).message}`;
  }
};

const checked = (
  value: unknown,
  source: LoadablePlugin,
  provides: readonly string[],
): Result.Result<Plugin, string> => {
  const { name } = source.record;
  const shape = Schema.decodeUnknownResult(NativeShape)(value, {
    errors: 'all',
  });
  if (Result.isFailure(shape))
    return Result.fail(
      `its default export returned no plugin: ${shape.failure.message}`,
    );
  // cast: the shape above checked every field the harness reads; the value
  // kept is the module's own, not the decoded copy.
  const plugin = value as Plugin;
  if (plugin.id !== name)
    return Result.fail(
      `its plugin's id is ${JSON.stringify(plugin.id)}, not its installed name ${JSON.stringify(name)}`,
    );
  const refused = Object.entries(REFUSED_FIELDS).find(([field]) =>
    Object.hasOwn(plugin, field),
  );
  if (refused !== undefined) return Result.fail(refused[1]);
  const contributed = new Set(contributions(plugin));
  const declared = new Set(provides);
  const undeclared = Arr.filter(contributed, (item) => !declared.has(item));
  const absent = Arr.filter(declared, (item) => !contributed.has(item));
  if (undeclared.length > 0 || absent.length > 0)
    return Result.fail(
      [
        ...(undeclared.length === 0
          ? []
          : [
              `it contributes ${undeclared.join(', ')}, which its header does not declare`,
            ]),
        ...(absent.length === 0
          ? []
          : [
              `its header declares ${absent.join(', ')}, which it does not contribute`,
            ]),
      ].join('; '),
    );
  for (const tool of plugin.tools ?? []) {
    const unreadable = unreadableDefinition(name, tool);
    if (unreadable !== undefined)
      return Result.fail(
        `its tool ${JSON.stringify(tool.definition.name)} ${unreadable}`,
      );
  }
  return Result.succeed({
    ...plugin,
    id: installedPluginId(name),
    ...(plugin.tools !== undefined && {
      tools: plugin.tools.map((tool) => hostRun(name, tool)),
    }),
  });
};

/**
 * This process's directory under `dir`, where it copies the native code it
 * loads, removed with the scope. A process that is killed leaves its
 * directory behind, so the directories of processes no longer running are
 * removed first (one whose process id another process took since stays
 * until that one exits).
 */
const processCopies = Effect.fnUntraced(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(dir, { recursive: true });
  // Another process may be removing the same ones; one that cannot be
  // removed is logged and does not keep the others.
  const exited = (yield* fs.readDirectory(dir)).filter((name) => {
    const pid = /^(\d+)-/.exec(name)?.[1];
    return pid !== undefined && !processRunning(Number.parseInt(pid, 10));
  });
  yield* removeBestEffort(
    fs,
    exited.map((name) => path.join(dir, name)),
    'copy of native code an exited process left',
    { recursive: true },
  ).pipe(withLogChannel('plugins'));
  return yield* fs.makeTempDirectoryScoped({
    directory: dir,
    prefix: `${process.pid}-`,
  });
});

/** Import `entry` of `source` from a copy of its plugin made now under
 *  `copies` (or why no copy could be made), and call its default export;
 *  a failure is logged. */
const importEntry = (
  source: LoadablePlugin,
  entry: NativeEntry,
  copies: Result.Result<string, string>,
): Effect.Effect<NativePlugin, PluginError, FileSystem.FileSystem> => {
  const { name } = source.record;
  const failed = (reason: string, cause?: unknown) =>
    notLoaded(installedPluginId(name), reason, cause);
  return Effect.gen(function* () {
    if (Result.isFailure(copies)) return yield* failed(copies.failure);
    const copy = path.join(copies.success, name);
    yield* copyPlugin(path.dirname(entry.file), copy).pipe(
      Effect.mapError((error) => failed('copying it failed', error)),
    );
    const url = pathToFileURL(path.join(copy, NATIVE_ENTRY_FILE)).href;
    const module: unknown = yield* Effect.tryPromise({
      try: () => import(/* @vite-ignore */ url),
      catch: (cause) => failed('importing it threw', cause),
    });
    const make = Predicate.hasProperty(module, 'default')
      ? module.default
      : undefined;
    if (!Predicate.isFunction(make))
      return yield* failed(
        'its default export is not a function of the harness it runs on',
      );
    const value = yield* Effect.try({
      try: (): unknown => make(HOST),
      catch: (cause) => failed('its default export threw', cause),
    });
    const loaded = checked(value, source, entry.provides);
    if (Result.isFailure(loaded)) return yield* failed(loaded.failure);
    return { plugin: loaded.success, digest: source.trust.digest };
  }).pipe(
    Effect.tapError((error) =>
      Effect.logWarning(error.message).pipe(withLogChannel('plugins')),
    ),
  );
};

/**
 * Import the native entry of each of `sources` that has one, once, and
 * check what it returns: the plugins that loaded, and why each other did
 * not. Each is imported from a copy of its plugin made now in this
 * process's directory under `copies` (none is made when no source has
 * native code), which goes with the caller's scope.
 */
export const importNatives = Effect.fnUntraced(function* (
  sources: readonly LoadablePlugin[],
  copies: string,
): Effect.fn.Return<
  {
    readonly loaded: readonly NativePlugin[];
    readonly failed: readonly PluginError[];
  },
  never,
  FileSystem.FileSystem | Scope.Scope
> {
  const entries = sources.flatMap((source) =>
    source.plugin.native === null
      ? []
      : [{ source, entry: source.plugin.native }],
  );
  if (entries.length === 0) return { loaded: [], failed: [] };
  const home = yield* processCopies(copies).pipe(
    Effect.mapError(
      (error) => `no directory could be made for its copy: ${error.message}`,
    ),
    Effect.result,
  );
  const [loaded, failed] = yield* Effect.partition(
    entries,
    ({ source, entry }) => importEntry(source, entry, home),
    { concurrency: 'unbounded' },
  );
  return { loaded, failed };
});
