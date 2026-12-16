/**
 * How a parent's call launches a native child, and how it awaits one.
 *
 * Every native child (a `subagent` call's subagent, a `script` sent to the
 * background, a goal round through `self()`) is `executeAgent` under a
 * parent edge. A background child outlives its caller, even during its
 * opening. The caller waits only for the first commit and receives a
 * report when the child ends. An awaiting call reads that end directly.
 * Interrupting the wait stops the child, even if it is still opening.
 */
import { Effect } from 'effect';

import {
  type AgentOpeningError,
  executeAgent,
} from '@agent/runtime/executeAgent';
import type { RunToolCall } from '@agent/runtime/RunCall';
import {
  awaitRunEnd,
  RunRegistry,
  type AgentRunServices,
  type LaunchRejection,
} from '@agent/runtime/runRegistry';
import { logFailure } from '@logger/effectLog';
import {
  ToolError,
  type RunEnd,
  type RunId,
  type SubagentProgressNotify,
  type AgentConfig,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import { childOf, type RegisterRunOptions } from '@shared/session/runFacts';

/** What a child's end answers its awaiting call. */
export interface ChildRunEnd {
  readonly runId: RunId;
  readonly result: RunEnd;
}

/** A child's own opening checks its config against the tools it will use.
 *  Its first commit answers the parent whether or not it awaits the end. */
export const childLaunch = (
  runId: RunId,
  config: AgentConfig,
  registration: Omit<RegisterRunOptions, 'takesFollowUps' | 'identity'>,
  onProgress?: SubagentProgressNotify,
) =>
  executeAgent(runId, config, {
    entry: { kind: 'fresh', registration },
    onProgress,
  });

const CHANNEL = 'childLaunch';

/** What awaiting a child fails with: its launch, or its end not read or
 *  not recorded, as the call's error. */
export type ChildWaitError =
  | AgentOpeningError
  | LaunchRejection
  | DatabaseReadFailed
  | ToolError;

/** What a fresh child's `run.start` carries beyond its identity and its
 *  parent edge, as its launching call decided it. */
type ChildRegistration = Pick<
  RegisterRunOptions,
  'grants' | 'maxCostUsd' | 'seed'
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
      // The call let go, the child opening or running: the child's stop says
      // so, unless a stop of it (its parent's cascade) already did. Nobody
      // else reads an awaited child's end, so it does not run on unread. A
      // child that never reached the registry has nothing to release.
      const release = Effect.suspend(() =>
        runs.get(runId) === undefined
          ? Effect.void
          : runs.stop(runId, 'released').pipe(
              Effect.catchCause((cause) =>
                logFailure(
                  CHANNEL,
                  `Subagent ${runId}: its release was not recorded`,
                )(cause).pipe(
                  Effect.andThen(Effect.sync(() => runs.interrupt(runId))),
                ),
              ),
              Effect.andThen(runs.awaitDrained(runId)),
            ),
      );
      const launch = childLaunch(
        runId,
        config,
        { ...registration, parent: childOf(call, true) },
        notify,
      );
      const { end: result } = yield* runs
        .start(runId, launch, call.run.runId)
        .pipe(
          Effect.flatMap((activation) => awaitRunEnd(runId, activation)),
          Effect.onInterrupt(() => release),
          Effect.catchTag('RunEndMissing', (missing) =>
            Effect.fail(
              new ToolError(missing.message, { cause: missing.cause }),
            ),
          ),
        );
      return { runId, result };
    }),
  );
