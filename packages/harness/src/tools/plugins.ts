/**
 * A plugin: what one unit of the harness contributes (its tools, the probe
 * of its dependency, its switch, its prompt section and layers). The harness's built-ins are `harnessBuiltins`; an app
 * passes its list, built-ins included, to `processLayer`, and the
 * process's `ToolRegistry` holds it, which every
 * reader takes it from: availability probes, the first-install switch seed,
 * the switches, a run's injected tools, and the bundled skills at
 * `resources/plugins/<id>/skills`, which a switched-off plugin withholds with
 * its tools. How the app shows a plugin is its own record, keyed by id. An
 * installed plugin's native entry (`harness.mjs`) returns one too. The
 * process loads these entries once, at the first read of the plugin table
 * (`@tools/liveTools`). They have no row kinds, switch, probe or injected
 * tools.
 *
 * Rules: an id is persisted (the disabled-tools key, and the plugin a run's
 * offered tool records), so it never changes and is never reused; every
 * tool belongs to exactly one plugin (checked when the table is built). No
 * hooks or second event channels. A program
 * (`programs`) is one of its script modules, started by name. A plugin
 * holds state only in its process or session layer and writes rows only of
 * its own kinds (`factKinds`), through the one publisher.
 */

// Third-party imports
import { type Layer, Schema } from 'effect';

// Local imports
import type { ITool } from '@tools/core/ToolTypes';
import type { PluginToolServices } from '@agent/runtime/ToolServices';
import type { ExternalAgent } from '@agent/runtime/processRun';
import type { PlatformServices } from '@platform/processRuntime';
import {
  type RunId,
  type SessionRowDraft,
  type ToolFact,
  type FactName,
} from '@shared/schemas';
import type { SettingRow } from '@shared/state/stateSettings';
import type { ToolAvailabilityChecks } from '@tools/toolProbes';
import type {
  PluginHold,
  ProcessPluginLayer,
  Program,
  PromptSection,
  SessionPluginLayer,
} from '@tools/toolTable';

/**
 * The version and value schema a plugin reads and writes for one kind of
 * `plugin.fact`. The store indexes the latest fact of each kind per run.
 * A reader skips a different version or an invalid value with a warning.
 * If no loaded plugin registers the kind, the reader keeps the fact as
 * written and marks it `unavailable`. The run cannot resume here.
 * Fact kinds live beside their readers, in modules webviews can import.
 */
export interface FactKind {
  /** The plugin's id: a fact kind is its own plugin's, never another's. */
  readonly plugin: string;
  readonly kind: string;
  readonly version: number;
  readonly schema: Schema.Codec<unknown, unknown>;
}

/**
 * One plugin: what it contributes to a run. How an app shows it (a
 * dashboard card's copy, its setup guide, its settings rows) is the app's
 * own record, keyed by `id`.
 */
export interface Plugin {
  /** Stable, persisted identifier (the switch key, the plugin a run's
   *  offered tool records, and the name of its `resources/plugins/<id>/`
   *  directory): lowercase letters, digits and dashes, starting with a
   *  letter or digit. A list with any other id is refused. */
  readonly id: string;
  /** Its tools, registered by each tool's `definition.name`, in order. */
  readonly tools?: readonly ITool<Error, PluginToolServices>[];
  /** Explicitly shared with an external agent's own conversation. Never
   *  inferred from the native tools. Each body handles its own review
   *  through ToolContext or its host. No command, script or loop dispatch. */
  readonly externalTools?: readonly ITool<Error, PluginToolServices>[];
  /**
   * Present when the plugin has an external dependency: it is probed, and
   * while the dependency is missing a run is offered none of its tools, is
   * told of none of its programs and reads no prompt section of its.
   * Without it the plugin is built in and always available.
   */
  readonly availability?: ToolAvailabilityChecks;
  /** The plugin has a user switch, which a fresh install sets to this
   *  position; while off, its tools are withheld from every agent. A
   *  switched plugin with no `availability` is probed as needing nothing.
   *  Without a switch the plugin is always on. */
  readonly toggle?: 'on' | 'off';
  /** Tools of this plugin offered to every agent with tools, declared or not,
   *  while the plugin is on and a boolean catalog setting is on: tool name to
   *  setting row, or `true` for no setting but the plugin's own switch. An
   *  injected tool still passes the host and approval gates; a script's
   *  run (a program) and a text-only run get none. */
  readonly injectedWhen?: Readonly<Record<string, SettingRow<boolean> | true>>;
  /** Its section of each request's system text, pinned while it is on. */
  readonly prompt?: PromptSection;
  /** Process-lifetime services, up while the plugin is switched on or a step
   *  pins it. A host-supplied one (VS Code's setup commands) is passed with
   *  the host's plugin value. */
  readonly processLayer?: ProcessPluginLayer;
  /** Session-lifetime services, one per open session, up while the plugin
   *  is switched on or a step of that session pins it. */
  readonly sessionLayer?: SessionPluginLayer;
  /** The row kinds it owns (`plugin.fact`), on or off: rows outlive it. */
  readonly factKinds?: readonly FactKind[];
  /** The kinds it wrote before this build deleted them: a stored or
   *  imported row of one is an earlier build's, never a newer build's kind
   *  read unavailable. */
  readonly retiredFactKinds?: readonly Pick<FactKind, 'plugin' | 'kind'>[];
  /** Script module sources by name, imported as `builtIn:<name>`. */
  readonly scriptModules?: Readonly<Record<string, string>>;
  /** Those of its `scriptModules` a person or a model starts by name
   *  (`Program`), each under its module's name. */
  readonly programs?: Readonly<Record<string, Program>>;
  /** The external agents a listed plugin runs while on, keyed by the name
   *  a task starts on (`StartOptionsSchema.externalAgent`). Names are
   *  unique, nonempty and contain no colon. A task records `<plugin id>:<name>`. */
  readonly externalAgents?: Readonly<Record<string, ExternalAgent>>;
  /** The plugins it runs on, by id; a list lacking one is rejected. */
  readonly requires?: readonly string[];
}

/**
 * A plugin as its author writes it: its tools may require `RProcess`, the
 * services its process layer serves, and `RSession`, those its session layer
 * serves, beside the harness's. `definePlugin` checks that at compile time
 * (a tool that needs a service neither layer of its plugin serves does not
 * compile) and erases them: the table holds every plugin alike, and the step
 * that pins a plugin provides both its layers' services to its calls. */
export interface PluginDefinition<RProcess, RSession = never> extends Omit<
  Plugin,
  | 'tools'
  | 'externalTools'
  | 'processLayer'
  | 'sessionLayer'
  | 'availability'
  | 'externalAgents'
> {
  readonly externalAgents?: Readonly<
    Record<string, ExternalAgent<RProcess | RSession | PlatformServices>>
  >;
  readonly tools?: readonly ITool<
    Error,
    PluginToolServices | RProcess | RSession
  >[];
  readonly externalTools?: readonly ITool<
    Error,
    PluginToolServices | RProcess | RSession
  >[];
  readonly processLayer?: ProcessPluginLayer<RProcess>;
  readonly sessionLayer?: Layer.Layer<RSession, never, PluginHold>;
  /** Probed outside any step, whether or not the plugin is on: it may
   *  require only the process's probe services. Its own process services
   *  are offered while its layer is up, read with `Effect.serviceOption`. */
  readonly availability?: ToolAvailabilityChecks;
}

/** `value` with every array and object literal it is built of frozen, down
 *  to the first value of another kind (a schema, a layer, a function), which
 *  is its own module's to keep. One its owner froze at the top is still
 *  read through; `seen` ends a cycle. */
export const frozenLiterals = <T>(
  value: T,
  seen = new WeakSet<object>(),
): T => {
  if (typeof value !== 'object' || value === null || seen.has(value))
    return value;
  seen.add(value);
  const prototype: unknown = Object.getPrototypeOf(value);
  if (Array.isArray(value) || prototype === Object.prototype) {
    Object.freeze(value);
    for (const child of Object.values(value)) frozenLiterals(child, seen);
  }
  return value;
};

/** A plugin value from its definition, its own services erased: the
 *  harness's built-ins and an app's plugins are written the same way. The
 *  value is `plugin` itself, frozen with the arrays and records it is
 *  written with (its tools, its probe, its programs): every session of the
 *  process shares the one definition, and none can change it for the
 *  others. */
export const definePlugin = <RProcess = never, RSession = never>(
  plugin: PluginDefinition<RProcess, RSession>,
): Plugin =>
  // The step that pins the plugin serves its layers' services to its calls.
  // cast: `RProcess` and `RSession` are checked by the parameter type and
  // erased here.
  frozenLiterals(plugin) as unknown as Plugin;

/** The plugin fact kinds a store reads, by `plugin/kind`: each kind's
 *  current version and schema, or `retired` for one its plugin retired
 *  (`Plugin.retiredFactKinds`). */
export type FactKinds = Readonly<Record<FactName, FactKind | 'retired'>>;

/**
 * Throw unless every fact a call of `plugin`'s tool states is a row of one of
 * that plugin's own fact kinds, at the kind's version, with a value its
 * schema accepts: the dispatch turns the throw into the call's error result, so a
 * fact the store could not read back, or one that would mark the store as
 * written by a newer build, never commits.
 */
export function checkOwnFacts(
  toolName: string,
  plugin: Plugin | undefined,
  facts: readonly ToolFact[],
): void {
  for (const { kind, version, value, ...fact } of facts) {
    if (plugin === undefined)
      throw new Error(
        `the tool ${toolName} states the fact ${fact.plugin}/${kind}, but no loaded plugin offers it`,
      );
    const factKind = plugin.factKinds?.find((own) => own.kind === kind);
    if (factKind === undefined || fact.plugin !== plugin.id)
      throw new Error(`the fact ${fact.plugin}/${kind} is not its plugin's`);
    if (version !== factKind.version)
      throw new Error(
        `${factKind.plugin}/${kind} is at version ${factKind.version}`,
      );
    Schema.decodeUnknownSync(factKind.schema)(value);
  }
}

/**
 * The rows a call's facts commit under `runId`, in the batch that records
 * what they are facts of (its `tool.result`), so each commits with that
 * record or not at all.
 */
export const factRows = (
  facts: readonly ToolFact[],
  runId: RunId,
): readonly Extract<SessionRowDraft, { type: 'plugin.fact' }>[] =>
  facts.map((fact) => ({ type: 'plugin.fact', ...fact, aggregateId: runId }));
