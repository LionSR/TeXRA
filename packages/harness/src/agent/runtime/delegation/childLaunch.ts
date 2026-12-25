/**
 * How a call launches a native child of its run: {@link startChild} sends
 * it to the background, {@link awaitChild} waits for it and answers with
 * what it ended on.
 *
 * Every native child (a `subagent` call's subagent, a `script` sent to the
 * background, a `self()` call) is `executeAgent` under the call's parent
 * edge. A background child outlives its caller, even during its opening:
 * the caller waits only for the first commit and receives a report when the
 * child ends. An awaiting call reads that end directly, and interrupting
 * the wait stops the child, even if it is still opening.
 */
import { Effect, Exit, Option, Result } from 'effect';

import { unfinishedChildMessage } from '@agent/runtime/childDelivery';
import {
  executeAgent,
  type ExecuteAgentOptions,
} from '@agent/runtime/executeAgent';
import type { RunToolCall } from '@agent/runtime/RunCall';
import { awaitRunEnd, RunRegistry } from '@agent/runtime/runRegistry';
import { readRunReport } from '@agent/storage/runOwnership';
import {
  RUN_OUTCOME,
  SKIPPED_RESULT_NAME,
  type AgentConfig,
  type RunId,
  type ToolResult,
} from '@shared/schemas';
import { childOf } from '@shared/session/runFacts';
import { SessionViewAccess } from '@shared/session/runHistory';
import { requireRun } from '@shared/session/sessionView';
import { errorResult, executed } from '@tools/core/result';
import { toErrorMessage } from '@utils/errors/errorMessage';

/** What a child's `run.start` carries beyond the call that launched it. */
type ChildRegistration = Omit<
  Extract<ExecuteAgentOptions['entry'], { kind: 'fresh' }>['registration'],
  'parent'
>;

/** A child's own opening checks its config against the tools it will use.
 *  Its first commit answers the parent whether or not it awaits the end. */
const childRun = (
  call: RunToolCall,
  runId: RunId,
  config: AgentConfig,
  registration: ChildRegistration,
  awaited: boolean,
  onProgress?: ExecuteAgentOptions['onProgress'],
) =>
  executeAgent(runId, config, {
    entry: {
      kind: 'fresh',
      registration: { ...registration, parent: childOf(call, awaited) },
    },
    onProgress,
  });

/** Launch a child of `call` that outlives it. It registers with its
 *  opening, which commits here, so a receipt names a child that exists and
 *  a launch that fails before it fails the call. */
export const startChild = (
  call: RunToolCall,
  runId: RunId,
  config: AgentConfig,
  registration: ChildRegistration,
) =>
  RunRegistry.use((runs) =>
    runs.start(
      runId,
      childRun(call, runId, config, registration, false),
      call.run.runId,
    ),
  );

/** A child that failed its call, under the name a script catches. */
export const failedResult = (
  name: string,
  error: Error,
): Extract<ToolResult, { status: 'error' }> =>
  errorResult(toErrorMessage(error), {
    name: 'AgentFailed',
    summary: `'${name}' failed`,
  });

/**
 * Launch a child of `call`, wait for its end and answer the call with it:
 * the report its end stored, or the error a script's `await` throws for it.
 * The call holds one of its run's awaited-call permits throughout
 * (`AgentRun.awaitedCalls`): at most the child-run budget of a run's awaited
 * children run at once. `timeoutMs` is how long the call waits, for the
 * permit too, so it belongs to the wait and not to the child. The child's
 * progress prints on the call's card, one line per phrase: transient text,
 * never a row of the run.
 */
export const awaitChild = Effect.fn('awaitChild')(function* (
  call: RunToolCall,
  runId: RunId,
  config: AgentConfig,
  registration: ChildRegistration & { readonly name: string },
  {
    timeoutMs,
    reuse,
  }: {
    readonly timeoutMs: number | null | undefined;
    /** What a later call may take the result under (`reusable`): its key
     *  and, for a program or plugin agent, the revision the child ran. */
    readonly reuse?: {
      readonly key: string;
      readonly revision: string | undefined;
    };
  },
) {
  const { name } = registration;
  const runs = yield* RunRegistry;
  const launch = childRun(call, runId, config, registration, true, (phrase) =>
    call.emit(`Subagent '${name}' ${phrase}\n`),
  );
  const wait = Effect.acquireUseRelease(
    runs.register(runId, launch, call.run.runId),
    ({ answer }) => Effect.flatMap(answer, (at) => awaitRunEnd(runId, at)),
    // A wait that failed leaves nobody to read the child's end.
    ({ release }, exit) => (Exit.isFailure(exit) ? release : Effect.void),
  ).pipe(call.run.awaitedCalls.withPermits(1));
  const waited = yield* Effect.result(
    timeoutMs == null
      ? Effect.asSome(wait)
      : Effect.timeoutOption(wait, timeoutMs),
  );
  if (Result.isFailure(waited)) return failedResult(name, waited.failure);
  if (Option.isNone(waited.success))
    return errorResult(
      `'${name}' did not finish within ${timeoutMs} ms; its run was stopped.`,
      { name: 'TimedOut', summary: `'${name}' timed out` },
    );
  const { end } = waited.success.value;
  const views = yield* SessionViewAccess;
  const view = yield* views.latest;
  const facts = views.record(runId) ?? null;
  if (end.outcome !== RUN_OUTCOME.COMPLETED) {
    const message = yield* unfinishedChildMessage(
      runId,
      name,
      end,
      facts?.stop?.reason,
    );
    if (message === null)
      return errorResult(
        `The agent run ${runId} for '${name}' was stopped, so this call was skipped.`,
        { name: SKIPPED_RESULT_NAME, summary: `Skipped '${name}'` },
      );
    return end.outcome === RUN_OUTCOME.CANCELLED
      ? errorResult(message, {
          name: 'BudgetExceeded',
          summary: `'${name}' reached its cap`,
        })
      : errorResult(message, {
          name: 'AgentFailed',
          summary: `'${name}' failed`,
        });
  }
  // A child's end commits its report with its `run.end`: a completed child
  // with none is a defect.
  const report = yield* readRunReport(facts);
  if (report === null)
    return yield* Effect.die(
      new Error(`The agent run ${runId} completed without a report.`),
    );
  return {
    ...executed(report, `'${name}' finished`),
    value: {
      ...end.output,
      runId,
      outcome: end.outcome,
      cost: requireRun(view, runId).treeUsage.cost,
      spent: requireRun(view, call.run.runId).treeUsage.cost,
    },
    ...(reuse !== undefined && {
      reuseKey: reuse.key,
      ...(reuse.revision !== undefined && { revision: reuse.revision }),
    }),
  };
});
