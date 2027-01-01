/**
 * The plugin table: the plugin list an entry passes to `processLayer`, with
 * the native plugins this process loaded (`withNatives`), by plugin id, and each
 * tool by name. What a plugin contributes to the tool catalog is read off
 * its value. The `ToolRegistry` service holds the listed plugins outside a
 * run, and in one the table its launch read (`SessionTools.table`). This module
 * imports no tool or plugin layer, so a reader of the tag loads none of them.
 */
// Third-party imports
import {
  Context,
  Effect,
  type FileSystem,
  type Layer,
  type Option,
  Order,
  type Path,
  Result,
  type Scope,
  type Stream,
} from 'effect';

// Local imports
import type { ITool } from '@tools/core/ToolTypes';
import type { PluginToolServices } from '@tools/toolServices';
import type { AppSignals } from '@shared/appSignals';
import type { PluginContext } from '@platform/processRuntime';
import { readDisabledTools } from '@shared/state/disabledTools';
import {
  AppState,
  type ConfigProvider,
  type StateReadFailed,
  type StateStore,
  type StateWriteFailed,
} from '@shared/config/settings';
import {
  type externalAgentOf,
  factName,
  programOrigin,
  RUN_TOOLS_PLUGIN,
  type FactName,
} from '@shared/schemas';
import { programHeader } from '@common/plugins/pluginPrograms';
import type { FactKind, FactKinds, Plugin } from '@tools/plugins';
import { EXTERNAL_THREAD } from '@tools/externalAgent';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

/** The process's tool catalog's identifier: what a program that reads the
 *  catalog requires. */
export interface ToolCatalog {
  readonly _: unique symbol;
}

/** The process's tool catalog as a host, or a plugin's process layer,
 *  reads it. */
export interface ToolCatalogShape {
  /** The listed plugins whose switches are on, now and on each change.
   *  Following them starts no native plugin and holds no layer open. */
  readonly enabled: Stream.Stream<readonly Plugin[]>;
  /** Borrow a plugin's process services for the caller's scope without
   *  starting them; none while its layer is down. */
  readonly processServices: (
    plugin: string,
  ) => Effect.Effect<Option.Option<PluginContext>, never, Scope.Scope>;
  /** Switch a plugin that has a switch (`toggle`) on or off in the global
   *  state store, which every process follows (`AppState.changes`); any
   *  other id is refused loudly, and an invalid record refuses the write. */
  readonly setEnabled: (
    plugin: string,
    enabled: boolean,
  ) => Effect.Effect<void, StateReadFailed | StateWriteFailed>;
  /** The plugins switched off in the global state store now
   *  ({@link switchedOff}); none while no switch was written. */
  readonly disabled: Effect.Effect<ReadonlySet<string>, StateReadFailed>;
}

/** The process's tool catalog. */
export const ToolCatalog = Context.Service<ToolCatalog, ToolCatalogShape>(
  '@texra-ai/worldline/tools/ToolCatalog',
);

/**
 * What a plugin's process layer is built over: the tool catalog it belongs
 * to, and the process's filesystem, paths, child processes, application
 * state (a language server pool spawns and reads its settings) and signal
 * hub (the GitHub subscriptions announce their bindings).
 */
export type PluginLayerServices =
  | ToolCatalog
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner
  | AppState
  | AppSignals;

/**
 * A plugin's process-lifetime services (its `processLayer`): built
 * when the plugin is switched on or first pinned, released when it is
 * switched off and no step uses it. `ROut` is what it
 * serves its own plugin's code (`definePlugin`); the table holds it erased.
 * Work it must finish before the process ends is its layer's finalizer,
 * which runs after the sessions have closed.
 */
export type ProcessPluginLayer<ROut = never> = Layer.Layer<
  ROut,
  never,
  PluginLayerServices
>;

/**
 * A plugin's session-lifetime services (its `sessionLayer`): one build
 * per open session, up while the plugin is switched on, a step of that
 * session pins it, or work it started holds it (`PluginHold`), and closed
 * with the session. A tool gets its run from the call's `ToolContext`.
 */
export type SessionPluginLayer = Layer.Layer<never, never, PluginHold>;

/**
 * Keep the session layer that provides this service up until `until` ends:
 * for work a plugin starts that outlives the step that started it (an agent
 * CLI's detached child), so switching the plugin off does not drop state
 * that work still owns. The hold is taken before this returns.
 */
export class PluginHold extends Context.Service<
  PluginHold,
  (until: Effect.Effect<void>) => Effect.Effect<void>
>()('@texra-ai/worldline/tools/PluginHold') {}

/**
 * A plugin's section of each request's system text. Return a string
 * synchronously, or `''` for no section. Each callback gets its own copy
 * of the offered names. A throw or a non-string result fails the step
 * before the run records the offer.
 */
export type PromptSection = (ctx: {
  readonly offered: readonly string[];
  /** The run's workspace configuration, for a section that follows a
   *  setting of its plugin's. */
  readonly config: ConfigProvider;
}) => string;

/**
 * One of a plugin's script modules that a person or a model starts by name,
 * as the module's header declares it ({@link Plugin.scriptModules}): its
 * default export is `async (args, launch) => result`, and a run opened on it
 * (`AgentConfig.script` of kind `program`) is a script run that imports the
 * module and calls that export with the launch's `args` and
 * `{ instruction, inputFiles, contextFiles, mediaFiles }`; what it returns
 * is the run's reply. The plugin wrote
 * it, not a model, so the launch that chose it granted it: its tools are
 * the listed ones past any switch, its `subagent` calls run under the launch's
 * approval, and its prompts and files pass as written.
 */
export interface Program {
  /** The id of the plugin whose module it is. */
  readonly plugin: string;
  /** One line: what the program does and the `args` it reads. The script
   *  tool's description lists it. */
  readonly description: string;
  /** The tools its run is offered, by name. */
  readonly tools: readonly string[];
}

/** The plugin table a run step reads: the app's listed plugins and the
 *  native plugins this process loaded, by plugin id; what each contributes
 *  (its tools, prompt section and layers) is read off its value. */
export interface ToolTable {
  /** Every plugin, the listed ones in the order the app listed them, then
   *  the native ones. */
  readonly entries: ReadonlyMap<string, Plugin>;
  /** The tool registered under `name` in any plugin, typed as plugins
   *  declare their tools (`Plugin.tools`). */
  readonly get: (name: string) => ITool<Error, PluginToolServices> | undefined;
  /** The programs the plugins' script modules declare, by name. */
  readonly programs: ReadonlyMap<string, Program>;
  /** The row kinds the plugins own, by `plugin/kind`
   *  (`Plugin.factKinds`): what a store opened in this process reads. A native plugin owns none. */
  readonly factKinds: FactKinds;
  /** The native plugins among `entries`, each with its digest, in the
   *  order they were accepted: what tells a native plugin from a listed
   *  one. */
  readonly natives: readonly NativePlugin[];
}

/**
 * A plugin an installed plugin's native entry returned, under that
 * installed plugin's id (`plugin:<name>`), and the trust digest it was
 * loaded at: what its tools' rows record, so a call recorded by a process
 * that loaded other files is not the same tool.
 */
export interface NativePlugin {
  readonly plugin: Plugin;
  readonly digest: string;
}

/** The ids of the plugins switched off in `store` now. A stored id counts
 *  only while its plugin declares a switch (`toggle`): one left from a
 *  switch that is gone, or of no plugin here, switches nothing. */
export const switchedOff = (
  { entries }: Pick<ToolTable, 'entries'>,
  store: StateStore,
): Effect.Effect<ReadonlySet<string>, StateReadFailed> =>
  Effect.map(
    readDisabledTools(store),
    (stored) =>
      new Set(
        [...stored].filter((id) => entries.get(id)?.toggle !== undefined),
      ),
  );

/** Only listed plugins can run external agents. Check the same owner and
 *  switch for a launch, a resume and a model change without opening a
 *  tool step. An existing task stays with the plugin it started on. */
export const registeredAgent = Effect.fn('registeredAgent')(function* ({
  plugin,
  name,
}: ReturnType<typeof externalAgentOf>) {
  const table = yield* ToolRegistry;
  for (const owner of table.entries.values()) {
    if (plugin !== undefined && owner.id !== plugin) continue;
    const agents = owner.externalAgents;
    const agent =
      agents && Object.hasOwn(agents, name) ? agents[name] : undefined;
    if (agent === undefined) continue;
    const off = yield* switchedOff(table, yield* AppState);
    return { owner, agent, enabled: !off.has(owner.id) };
  }
  return undefined;
});

/** The programs among `plugin`'s script modules, by name: those that begin
 *  with a program file's header (`@common/plugins/pluginPrograms`), so a
 *  program is declared one way whoever carries it. Fails on a wrong one. */
export const programsOf = (
  plugin: Pick<Plugin, 'id' | 'scriptModules'>,
): Result.Result<ReadonlyMap<string, Program>, string> => {
  const programs = new Map<string, Program>();
  for (const [name, source] of Object.entries(plugin.scriptModules ?? {})) {
    const header = programHeader(source);
    if (Result.isFailure(header))
      return Result.fail(
        `the program header of script module ${name} of plugin ${plugin.id} is wrong: ${header.failure}.`,
      );
    if (header.success !== undefined) {
      const { description, names: tools } = header.success;
      programs.set(name, { plugin: plugin.id, description, tools });
    }
  }
  return Result.succeed(programs);
};

/**
 * The table over `listed` and `natives`, or why it is not one. A listed
 * plugin's id is lowercase letters, digits and dashes, and not the id a
 * run's own tools record (`RUN_TOOLS_PLUGIN`); a native one's is
 * its installed plugin's, checked where it is loaded. Over both: a
 * repeated plugin id, tool name, external agent name or script module name,
 * an empty agent name, an agent or script module named with a colon,
 * a script module whose program header is wrong, a row kind a plugin
 * contributes twice, or a plugin another `requires` that is missing.
 */
const tableOf = (
  listed: readonly Plugin[],
  natives: readonly NativePlugin[],
): Result.Result<ToolTable, string> => {
  const plugins = [...listed, ...natives.map(({ plugin }) => plugin)];
  const entries = new Map<string, Plugin>();
  const byName = new Map<string, ITool<Error, PluginToolServices>>();
  const agents = new Set<string>();
  const externalTools = new Set<string>();
  for (const plugin of plugins) {
    for (const tool of plugin.externalTools ?? []) {
      const { name, schema } = tool.definition;
      if (externalTools.has(name))
        return Result.fail(
          `external tool ${name} of plugin ${plugin.id} is already registered.`,
        );
      if (!schema || tool.command || tool.requiresApproval === true)
        return Result.fail(
          `external tool ${name} of plugin ${plugin.id} must decode its input and handle its own review.`,
        );
      externalTools.add(name);
    }
    for (const name of Object.keys(plugin.externalAgents ?? {})) {
      // The task records <plugin id>:<name> and resumes at the last colon.
      if (!name || name.includes(':'))
        return Result.fail(
          `external agent name ${JSON.stringify(name)} of plugin ${plugin.id} must be nonempty and contain no colon.`,
        );
      if (agents.has(name))
        return Result.fail(
          `external agent ${name} of plugin ${plugin.id} is already registered.`,
        );
      agents.add(name);
    }
    // A listed id names its resources directory and its switch: one plain
    // path segment, so it can neither escape nor alias another plugin's.
    if (listed.includes(plugin) && !/^[a-z0-9][a-z0-9-]*$/.test(plugin.id))
      return Result.fail(
        `plugin id ${JSON.stringify(plugin.id)} is not lowercase letters, digits and dashes.`,
      );
    if (plugin.id === RUN_TOOLS_PLUGIN)
      return Result.fail(
        `plugin id ${RUN_TOOLS_PLUGIN} is reserved for the tools a run holds itself.`,
      );
    if (entries.has(plugin.id))
      return Result.fail(`plugin ${plugin.id} is listed twice.`);
    entries.set(plugin.id, plugin);
    for (const tool of plugin.tools ?? []) {
      const { name } = tool.definition;
      if (byName.has(name))
        return Result.fail(
          `tool ${name} of plugin ${plugin.id} is already registered.`,
        );
      byName.set(name, tool);
    }
  }
  for (const { id, requires } of plugins) {
    const missing = requires?.find((needed) => !entries.has(needed));
    if (missing !== undefined)
      return Result.fail(
        `plugin ${id} runs on plugin ${missing}, which is not listed.`,
      );
  }
  const modules = plugins.flatMap(({ scriptModules = {} }) =>
    Object.keys(scriptModules),
  );
  if (new Set(modules).size !== modules.length)
    return Result.fail('two plugins ship a script module of one name.');
  // A name with a colon is a program read from a file (`<plugin>:<name>`,
  // `own:<name>`), so a plugin's module can never be mistaken for one.
  const qualified = modules.find((name) => programOrigin(name) !== 'listed');
  if (qualified !== undefined)
    return Result.fail(`script module ${qualified} has a colon in its name.`);
  // A program is started by its module's name, which the check above keeps
  // unique across the table.
  const programs = new Map<string, Program>();
  for (const plugin of plugins) {
    const own = programsOf(plugin);
    if (Result.isFailure(own)) return Result.fail(own.failure);
    for (const [name, program] of own.success) programs.set(name, program);
  }
  const factKinds = new Map<FactName, FactKind>();
  for (const { id, factKinds: own = [], externalAgents } of plugins)
    for (const factKind of externalAgents ? [...own, EXTERNAL_THREAD] : own) {
      const name = factName({ plugin: id, kind: factKind.kind });
      if (factKinds.has(name))
        return Result.fail(
          `plugin ${id} contributes the row kind ${name} twice.`,
        );
      factKinds.set(name, factKind);
    }
  return Result.succeed({
    entries,
    get: (name) => byName.get(name),
    programs,
    factKinds: Object.fromEntries(factKinds),
    natives,
  });
};

/**
 * The table over `plugins`, which the app lists in order. A list the
 * table refuses (`tableOf`) is a defect of the list, rejected when it is
 * built. A plugin with a switch and no availability probe is probed as
 * needing nothing.
 */
export function toolTable(plugins: readonly Plugin[]): ToolTable {
  const table = tableOf(plugins, []);
  if (Result.isFailure(table))
    throw new Error(`The plugin list is not valid: ${table.failure}`);
  return table.success;
}

/**
 * `listed` with the native plugins loaded, each judged whole against
 * the table the ones accepted before it made: one whose tool or module
 * name another plugin holds, or that runs on a plugin the table lacks, is
 * withheld with its reason, and the rest load. The plugins are judged in
 * passes, in order of their ids, until a pass accepts none: one that runs
 * on a native plugin judged after it loads in the next pass, whatever the
 * names. What no pass accepts (a collision, a plugin nobody loads, or a
 * cycle of plugins that run on each other) is withheld with the reason its
 * last judgement gave. The same set gives the same table.
 */
export const withNatives = (
  listed: ToolTable,
  natives: readonly NativePlugin[],
): {
  readonly table: ToolTable;
  /** Each native plugin left out, with why. */
  readonly withheld: readonly {
    readonly native: NativePlugin;
    readonly reason: string;
  }[];
} => {
  const base = [...listed.entries.values()];
  let table = listed;
  const accepted: NativePlugin[] = [];
  let withheld = natives
    .toSorted(Order.mapInput(Order.String, (native) => native.plugin.id))
    .map((native) => ({ native, reason: 'it was not judged' }));
  for (let progress = true; progress && withheld.length > 0;) {
    progress = false;
    const judged: typeof withheld = [];
    for (const { native } of withheld) {
      const next = tableOf(base, [...accepted, native]);
      if (Result.isFailure(next)) judged.push({ native, reason: next.failure });
      else {
        accepted.push(native);
        table = next.success;
        progress = true;
      }
    }
    withheld = judged;
  }
  return { table, withheld };
};

/** The listed plugin table. A run's launch provides the one with the native
 *  plugins this process loaded, for the whole run. */
export class ToolRegistry extends Context.Service<ToolRegistry, ToolTable>()(
  '@texra-ai/worldline/tools/ToolRegistry',
) {}
