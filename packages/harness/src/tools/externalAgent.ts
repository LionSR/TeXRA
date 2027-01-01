/** What a plugin writes an agent outside the harness with
 *  (`Plugin.externalAgents`): its turns, each a whole external process, and
 *  what a turn reports. `@agent/runtime/processRun` runs them. */
import { type Effect, Schema } from 'effect';
import type { PlanRoute } from '@texra-ai/llm';

import type { PluginError } from '@common/plugins/pluginManifest';
import type { PlanQuotas } from '@model/planQuotas';
import type { PlatformServices } from '@platform/processRuntime';
import type { PlanReading } from '@shared/model/planUsage';
import type { StateReadFailed } from '@shared/config/settings';
import type { ChildRunDelivery, ProcessExit, RunId } from '@shared/schemas';
import type { AgentTrace } from '@shared/session/agentTrace';
import type { ToolEnv } from '@tools/core/ToolTypes';
import type { FactKind } from '@tools/plugins';

/** What one process turn reports as it returns. */
export interface ProcessReport {
  /** The delivery its parent reads, typed. One that carries a failure
   *  (`message`: an SDK's error result, reported without throwing) ends a
   *  run with no exit of its own failed with it, still delivered. */
  readonly report: ChildRunDelivery;
  /** How a command exited, recorded on the run's `run.end`: a code other
   *  than 0 ends the run failed, its report still delivered. */
  readonly exit?: ProcessExit;
  /** An agent's guess at the message the person sends next, recorded on
   *  the `run.end` of a turn that completed. */
  readonly suggestedFollowUp?: string;
}

/** A process run's one turn, built around the run's trace. `R` is what an
 *  external agent's turn reads of its own plugin's services. */
export interface ProcessTurn<R = never> {
  /** The turn: the whole process, its output on the trace, over the
   *  process's services (a spawner, the filesystem). A stop interrupts it:
   *  a foreign call takes its signal from that interruption
   *  (`Effect.abortSignal`). */
  readonly run: Effect.Effect<ProcessReport, Error, PlatformServices | R>;
  /** The delivery of a turn that threw. */
  readonly reportError: (error: Error) => ChildRunDelivery;
}

/** The fact an external agent's run keeps (`plugin.fact`, under the agent's
 *  plugin): the id of the agent's own conversation its next turn continues. */
export const EXTERNAL_THREAD = Object.freeze({
  kind: 'thread',
  version: 1,
  schema: Schema.NonEmptyString,
} satisfies FactKind);

/** What an external agent's turn is given. */
export interface ExternalTurn {
  readonly logger: AgentTrace;
  readonly runId: RunId;
  /** What the turn is asked: the task's instruction, or the messages sent
   *  to it since its last turn. With no `thread` to continue, all the run
   *  was asked so far: its instruction and every message. */
  readonly prompt: string;
  /** The turn's own instruction or messages as a person reads them, without the envelopes that address a
   *  message to a model: what a report repeats to say what it answers. */
  readonly asked: string;
  /** The run's model string, as its configuration names it. */
  readonly model: string;
  /** The conversation of the agent's own that the turn continues, by the id
   *  {@link keepThread} last recorded; undefined when no turn of the run kept
   *  one. */
  readonly thread: string | undefined;
  /** Record that the run's later turns continue the agent's conversation
   *  `id`, however this one ends. Call it once the agent can continue it. */
  readonly keepThread: (id: string) => Effect.Effect<void, Error>;
  /** Whether the run's work runs unasked (`workAutoApproved`). */
  readonly autoApproved: boolean;
  /** Where the run works, as a tool's call reads it. */
  readonly env: ToolEnv;
  /** The offered tools and their contributing plugins' prompt sections.
   *  Read again on each call so a switch or a detached host revokes access. */
  readonly tools: Effect.Effect<
    {
      readonly instructions: string;
      readonly definitions: readonly {
        readonly name: string;
        readonly description?: string;
        readonly inputSchema: Readonly<Record<string, unknown>>;
        readonly call: (
          input: unknown,
        ) => Effect.Effect<string, Error, PlatformServices>;
      }[];
    },
    StateReadFailed | PluginError
  >;
}

/**
 * An agent outside the harness (a coding agent's CLI) that a plugin
 * registers by name (`Plugin.externalAgents`): a task started on it
 * (`StartOptionsSchema.externalAgent`) is answered by its turns in place of
 * the harness's loop, with its own model access, prompt and tools. `R` is
 * what its turn reads of its plugin's own services.
 */
export interface ExternalAgent<R = never> {
  readonly turn: (turn: ExternalTurn) => ProcessTurn<R>;
  /** What is known now of the quota of the account the agent signs in
   *  with, for an agent that can tell. It is read when someone asks (the
   *  `resources` tool, for each agent whose plugin is on) and never on a
   *  timer, so an agent that asks its CLI keeps the answer a while itself.
   *  It runs in a tool's call, where the process's `PlanQuotas` is too. */
  readonly quota?: Effect.Effect<AgentQuota, never, R | PlanQuotas>;
}

/** An external agent's account quota: the windows its account is metered
 *  by and when the least recent of them was learned, in epoch
 *  milliseconds, with the subscription plan that bills the same account
 *  when there is one (the two then draw on one quota); or why nothing is
 *  known. */
export type AgentQuota =
  | (PlanReading & { readonly plan?: PlanRoute })
  | { readonly unknown: string };
