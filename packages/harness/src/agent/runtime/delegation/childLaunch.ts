/**
 * How a parent's call launches a native child, and how it awaits one.
 *
 * Every native child (a `subagent` call's subagent, a `script` sent to the
 * background, a `self()` call) is `executeAgent` under a
 * parent edge. A background child outlives its caller, even during its
 * opening. The caller waits only for the first commit and receives a
 * report when the child ends. An awaiting call reads that end directly.
 * Interrupting the wait stops the child, even if it is still opening.
 */
import { Cause, Effect, Exit } from 'effect';

import {
  type AgentOpeningError,
  executeAgent,
  type ExecuteAgentOptions,
} from '@agent/runtime/executeAgent';
import type { RunToolCall } from '@agent/runtime/RunCall';
import type { SubagentProgressNotify } from '@agent/runtime/run/AgentRun';
import {
  awaitRunEnd,
  RunRegistry,
  type AgentRunServices,
  type LaunchRejection,
} from '@agent/runtime/runRegistry';
import {
  ToolError,
  type RunEnd,
  type RunId,
  type AgentConfig,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import { childOf } from '@shared/session/runFacts';

/** What a child's end answers its awaiting call. */
export interface ChildRunEnd {
  readonly runId: RunId;
  readonly result: RunEnd;
}

type FreshRegistration = Extract<
  ExecuteAgentOptions['entry'],
  { kind: 'fresh' }
>['registration'];

/**
 * Start a background child of `call` under `runId`. Its parent edge is
 * read off the call once, for both its registration and the registry, which
 * reaches it by that edge before it commits. Answers once its opening has
 * committed; its report arrives on the parent's input when it ends.
 */
export const startBackgroundChild = (
  call: RunToolCall,
  runId: RunId,
  config: AgentConfig,
  registration: Omit<FreshRegistration, 'parent'>,
) => {
  const parent = childOf(call, false);
  return RunRegistry.use((runs) =>
    runs.start(
      runId,
      executeAgent(runId, config, {
        entry: { kind: 'fresh', registration: { ...registration, parent } },
      }),
      parent.id,
    ),
  );
};

/** What awaiting a child fails with: its launch, or its end not read or
 *  not recorded, as the call's error. */
type ChildWaitError =
  | AgentOpeningError
  | LaunchRejection
  | DatabaseReadFailed
  | ToolError;

/** What a fresh child's `run.start` carries beyond its parent edge, as its
 *  launching call decided it. */
type ChildRegistration = Pick<
  FreshRegistration,
  'name' | 'grants' | 'maxCostUsd' | 'seed'
>;

/** Launch one child of `call` under `runId` and read its end back. The
 *  child takes the keys the calling run's launch brought, and `notify` gets
 *  its progress for the call's card. The call holds one of its run's
 *  awaited-call permits throughout (`AgentRun.awaitedCalls`): at most the
 *  child-run budget of a run's awaited children run at once. */
export const executeSubagentInBand = (
  call: RunToolCall,
  runId: RunId,
  config: AgentConfig,
  registration: ChildRegistration,
  notify: SubagentProgressNotify,
): Effect.Effect<ChildRunEnd, ChildWaitError, AgentRunServices> =>
  call.run.awaitedCalls.withPermits(1)(
    Effect.gen(function* () {
      const runs = yield* RunRegistry;
      const parent = childOf(call, true);
      const launch = executeAgent(runId, config, {
        entry: { kind: 'fresh', registration: { ...registration, parent } },
        onProgress: notify,
      });
      const { end: result } = yield* Effect.acquireUseRelease(
        runs.register(runId, launch, parent.id),
        ({ answer }) => Effect.flatMap(answer, (at) => awaitRunEnd(runId, at)),
        ({ release }, exit) =>
          Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause)
            ? release()
            : Effect.void,
      ).pipe(
        Effect.catchTag('RunEndMissing', (missing) =>
          Effect.fail(new ToolError(missing.message, { cause: missing.cause })),
        ),
      );
      return { runId, result };
    }),
  );
