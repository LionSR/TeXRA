/**
 * A plugin: what one unit of the harness contributes (its tools, the probe of
 * its dependency, its switch, its prompt section and layers). The harness's
 * built-ins are `harnessBuiltins`; an app passes its list, built-ins included,
 * to `processLayer`, and the process's `ToolRegistry` holds it. An installed
 * plugin's native entry (`harness.mjs`) returns one too, with no row kinds,
 * switch, probe or injected tools.
 *
 * Rules: an id is persisted, so it never changes and is never reused; every
 * tool belongs to exactly one plugin. A plugin holds state only in its process
 * or session layer and writes rows only of its own kinds (`factKinds`), through
 * the one publisher.
 */
import { type Effect, type FileSystem, type Layer, Schema } from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import type { ITool } from '@tools/core/ToolTypes';
import type { PluginToolServices } from '@tools/toolServices';
import type { ExternalAgent } from '@tools/externalAgent';
import type { PlatformServices } from '@platform/processRuntime';
import {
  type RunId,
  type SessionRowDraft,
  type StatedFact,
  type ToolFact,
  type FactName,
} from '@shared/schemas';
import type {
  PluginHold,
  ProcessPluginLayer,
  PromptSection,
  SessionPluginLayer,
} from '@tools/toolTable';

/**
 * The version and value schema a plugin reads and writes for one kind of
 * `plugin.fact`. The store indexes the latest fact of each kind per run. A
 * reader skips a different version or an invalid value with a warning. If no
 * loaded plugin registers the kind, the reader keeps the fact as written and
 * marks it `unavailable`, and the run cannot resume here. Fact kinds live
 * beside their readers, in modules webviews can import.
 */
export interface FactKind {
  /** The kind's name within the plugin that lists it, whose id its rows
   *  carry. */
  readonly kind: string;
  readonly version: number;
  readonly schema: Schema.Codec<unknown, unknown>;
}

/** One plugin. How an app shows it is the app's own record, keyed by `id`. */
export interface Plugin {
  /** Stable, persisted identifier (the switch key, the plugin a run's offered
   *  tool records, and the name of its `resources/plugins/<id>/` directory):
   *  lowercase letters, digits and dashes, starting with a letter or digit. */
  readonly id: string;
  /** Its tools, registered by each tool's `definition.name`, in order. */
  readonly tools?: readonly ITool<Error, PluginToolServices>[];
  /** Explicitly shared with an external agent's own conversation. Never
   *  inferred from the native tools. Each body handles its own review
   *  through ToolContext or its host. No command, script or loop dispatch. */
  readonly externalTools?: readonly ITool<Error, PluginToolServices>[];
  /**
   * Whether the program this plugin depends on is here, with a short badge and
   * an explanation for a dashboard. While it is missing a run is offered none
   * of the plugin's tools, is told of none of its programs and reads no prompt
   * section of its. A failure is logged and withholds nothing.
   *
   * It runs outside any step, whether or not the plugin is on. The plugin's own
   * process services are there while its layer is up: read one with
   * `Effect.serviceOption`.
   */
  readonly availability?: Effect.Effect<
    {
      readonly available: boolean;
      readonly statusLabel?: string;
      readonly statusDetail?: string;
    },
    Error,
    FileSystem.FileSystem | ChildProcessSpawner
  >;
  /** The plugin has a user switch, which a fresh install sets to this
   *  position; while off, its tools are withheld from every agent. Without
   *  a switch the plugin is always on. */
  readonly toggle?: 'on' | 'off';
  /** The names of its tools offered to every agent with tools, declared or
   *  not, while the plugin is on. They still pass the host
   *  gate; a script's run (a program) and a text-only run get none. */
  readonly injected?: readonly string[];
  /** Its section of each request's system text, pinned while it is on. */
  readonly prompt?: PromptSection;
  /** Process-lifetime services, up while the plugin is switched on or a step
   *  pins it. */
  readonly processLayer?: ProcessPluginLayer;
  /** Session-lifetime services, one per open session, up while the plugin
   *  is switched on or a step of that session pins it. */
  readonly sessionLayer?: SessionPluginLayer;
  /** The row kinds it owns (`plugin.fact`), on or off: rows outlive it. */
  readonly factKinds?: readonly FactKind[];
  /** Script module sources by name, imported as `builtIn:<name>`. One that
   *  begins as a program file does, with `export const description = '...';`
   *  and `export const uses = ['...'];`, is also a program (`Program`) a
   *  person or a model starts by its name. */
  readonly scriptModules?: Readonly<Record<string, string>>;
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
 * serves, beside the harness's. `definePlugin` checks that at compile time and
 * erases them; the step that pins a plugin provides both to its calls.
 */
export interface PluginDefinition<RProcess, RSession = never> extends Omit<
  Plugin,
  'tools' | 'externalTools' | 'processLayer' | 'sessionLayer' | 'externalAgents'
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
}

/** `value` with every array and object literal it is built of frozen, down to
 *  the first value of another kind (a schema, a layer, a function), which is
 *  its own module's to keep. `seen` ends a cycle. */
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
    Object.values(value).forEach((child: unknown) =>
      frozenLiterals(child, seen),
    );
  }
  return value;
};

/** A plugin value from its definition, its own services erased. The value is
 *  `plugin` itself, frozen: every session of the process shares the one
 *  definition. */
export const definePlugin = <RProcess = never, RSession = never>(
  plugin: PluginDefinition<RProcess, RSession>,
): Plugin =>
  // cast: `RProcess` and `RSession` are checked by the parameter type and
  // erased here; the step that pins the plugin serves them.
  frozenLiterals(plugin) as unknown as Plugin;

/** The plugin fact kinds a store reads, by `plugin/kind`: each kind's
 *  current version and schema. */
export type FactKinds = Readonly<Record<FactName, FactKind>>;

/**
 * The facts a call of `plugin`'s tool states, as its plugin's: throws unless
 * each is of one of that plugin's own fact kinds, at the kind's version,
 * with a value its schema accepts. The dispatch turns the throw into the
 * call's error result, so a fact the store could not read back, or one that
 * would mark the store as written by a newer build, never commits.
 */
export function checkOwnFacts(
  toolName: string,
  plugin: Plugin | undefined,
  facts: readonly StatedFact[],
): readonly ToolFact[] {
  return facts.map(({ kind, version, value }) => {
    if (plugin === undefined)
      throw new Error(
        `the tool ${toolName} states a ${kind} fact, but no loaded plugin offers it`,
      );
    const factKind = plugin.factKinds?.find((own) => own.kind === kind);
    if (factKind === undefined)
      throw new Error(`${plugin.id} has no fact kind ${kind}`);
    if (version !== factKind.version)
      throw new Error(`${plugin.id}/${kind} is at version ${factKind.version}`);
    Schema.decodeUnknownSync(factKind.schema)(value);
    return { plugin: plugin.id, kind, version, value };
  });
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
