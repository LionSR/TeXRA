/** Built-ins read a call's position in the run and its internal services.
 *  Plugins see the public call through `ToolContext`. */
import { Context, type Deferred, Effect } from 'effect';

import type { Inbox } from '@agent/followUp/Inbox';
import type { ScriptOp } from '@agent/codeSandbox/codeSandbox';
import { type ToolDefinition, type ToolResultPayload } from '@shared/schemas';
import type { SessionRoots } from '@platform/workspaceRoots';
import type {
  Approvals,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import type { RunState } from '@shared/session/runState';
import { ToolContext, type ToolContextShape } from '@tools/core/ToolTypes';

import type { Interactions } from './HostInteractions';
import type { ProjectTools } from './loop/step';
import type { InvokeError } from './ModelInvoker';
import type { PeerSessions } from './peerSessions';
import type { SessionServices } from './rootLaunch';
import type { RunRegistry } from './runRegistry';
import type { PluginToolServices } from '@tools/toolServices';
import type { AgentRunShape } from './run/AgentRun';

/** The program a `script` call runs, as its call's arguments carry it. */
export interface ScriptSource {
  readonly source: string;
  readonly title: string | null;
}

/**
 * How a `script` call's guest reaches the run's tools: through the run
 * loop's per-call program, which commits each call's rows (`script.call`,
 * `tool.intent`, `tool.result`).
 */
export interface ScriptDoor {
  /** The tools the guest may call, as the step that offered the script
   *  pinned them: its offered tools, less `script`, each with its plugin
   *  and, for a tool that is also a script global, the field the global
   *  takes first (`ITool.scriptGlobal`). */
  readonly catalog: readonly {
    readonly definition: ToolDefinition;
    readonly plugin: string;
    readonly positional?: string;
  }[];
  /** The modules the guest may import, source by specifier, as the step
   *  that offered the script pinned them. */
  readonly modules: Readonly<Record<string, string>>;
  /**
   * Finishes one issued call, at its `tool.result` commit: its result and
   * the attachment bytes that commit captured. With `answer`, the call is
   * one of the script's own host functions (`searchTools`, `describeTool`),
   * which `answer` finishes reading nothing but {@link catalog} and
   * {@link modules}: it is recorded as a call with no card or tool.
   */
  readonly call: (
    op: ScriptOp,
    answer?: () => ToolResultPayload['result'],
  ) => Effect.Effect<
    Pick<ToolResultPayload, 'result' | 'attachments'>,
    InvokeError
  >;
}

/**
 * What a call a script issued knows of that script: what a person is shown
 * of it, and what the script's calls share for as long as it runs here.
 */
export interface ScriptScope extends ScriptSource {
  /** The `script` call that issued this one. */
  readonly callId: string;
  /** The calls the script has issued so far, this one included, in issue
   *  order, as their `script.call` rows record them. */
  readonly calls: Effect.Effect<
    readonly { readonly toolName: string; readonly input: unknown }[]
  >;
  /**
   * The value the script's calls share under `key`, a key its caller
   * declares once with the value's type and failure: the first call to ask
   * makes it, and every later one, concurrent or not, gets what that made
   * (its failure included). Held in memory for the script's run in this
   * process; what must outlive a restart is made from rows.
   */
  readonly shared: <A, E, R>(
    key: Context.Key<unknown, Deferred.Deferred<A, E>>,
    make: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
}

/** Run internals used by built-in tools. */
type BuiltinRun = Pick<
  AgentRunShape,
  | 'runId'
  | 'config'
  | 'model'
  | 'scope'
  | 'logger'
  | 'stopAfterCycle'
  | 'steps'
  | 'awaitedCalls'
>;

/** A call made under a run, as its loop dispatched it (`RunCall`). */
export interface RunCallShape {
  /** The run the call works for, as the built-ins read it. */
  readonly run: BuiltinRun;
  /** The response whose call this is; a script's calls are its script's.
   *  A provider's call ids are unique within one response only. */
  readonly responseId: string;
  /** The card this call's rows open under: what a run the call launches
   *  names as its `parent.call.card`. */
  readonly logId: string;
  /** The run's state as its rows stand when read, from the loop's cell:
   *  what it has read and edited so far, a sibling call's finished result
   *  included, and the view its response was sent with, so a resumed run
   *  answers as the live one did. */
  readonly state: Effect.Effect<RunState>;
  /** The script that issued this call; null for a call a response issued. */
  readonly script: ScriptScope | null;
  /** For a `script` call, the door its guest calls the run's tools
   *  through, opened on the script the call runs and built in the scope
   *  that yields it, which owns the calls the guest issues: an end of it
   *  other than an interrupt finishes each still without a result as
   *  skipped, before the script's own result commits; an interrupt leaves
   *  them to the resume, which settles them with the script as outcome
   *  unknown. Null for any other call. */
  readonly scriptCalls:
    | ((
        script: ScriptSource,
      ) => Effect.Effect<
        ScriptDoor,
        never,
        PluginToolServices | SessionServices
      >)
    | null;
  /** Whether a `PreToolUse` hook wants a person to answer for the call: the
   *  review its body opens (an edit, a delegation proposal) then waits for
   *  one. */
  readonly hookAsks?: boolean;
}

/** The current call's place in its run, which the run loop provides beside
 *  each call. */
export class RunCall extends Context.Service<RunCall, RunCallShape>()(
  '@texra-ai/worldline/agent/RunCall',
) {}

type ToolSession =
  | SessionRoots
  | SessionViewAccess
  | SessionLog
  | ProjectTools
  | RunRegistry
  | Inbox
  | Approvals
  | Interactions
  | PeerSessions;

/** A built-in usable on both native and external turns may also read
 * the project, its runs and their input, and the other open projects. */
export const inToolSession = <A, E, R>(
  body: (call: ToolContextShape) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, Exclude<R, ToolSession> | ToolContext> =>
  // cast: these session services stay private to built-ins.
  Effect.flatMap(ToolContext, body) as Effect.Effect<
    A,
    E,
    Exclude<R, ToolSession> | ToolContext
  >;

/** Only the loop places a call in a response or script. */
export const inRunSession = <A, E, R>(
  body: (call: RunToolCall) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E, Exclude<R, SessionServices | RunCall> | ToolContext> =>
  // cast: the loop provides RunCall beside ToolContext.
  inToolSession((call) =>
    Effect.flatMap(RunCall, (place) => body({ ...call, ...place })),
  ) as Effect.Effect<A, E, Exclude<R, SessionServices | RunCall> | ToolContext>;

/** A built-in's call: the call, where its requests open, the run, and its
 *  place in the run. */
export type RunToolCall = ToolContextShape & RunCallShape;
