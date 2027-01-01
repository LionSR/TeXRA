/**
 * The background leg of a model attempt: submit, commit the accepted operation,
 * observe it, and cancel it when the user stops the run.
 */
import { Clock, Effect, Exit, Stream } from 'effect';

import {
  ModelError,
  type Model,
  type ResolvedTurn,
  type TurnEvent,
} from '@texra-ai/llm';
import type { BoundModel } from '@agent/runtime/modelAccess/ModelAccess';
import type { InvocationRef } from '@shared/schemas';

import type { AcceptedOperation } from '@shared/session/inFlight';
import { type RunCell, SessionLog } from '@shared/session/runHistory';
import type { InvokeError } from '../ModelInvoker';
import type { AgentRunShape } from './AgentRun';

type BackgroundTurn = Extract<ResolvedTurn, { mode: 'background' }>;
type Background = NonNullable<Model['background']>;

/**
 * How long accepted background work is observed after its submission. The
 * absolute deadline is on the `accepted` row: a resume observes under it.
 */
const BACKGROUND_MAX_DURATION_MS = 3 * 60 * 60 * 1000;

/** How long a user stop waits on the provider to cancel background work. */
const BACKGROUND_CANCEL_TIMEOUT_MS = 15_000;

/** End observation after a confirmed cancellation or a failed retrieval. */
export const retireBackground = (cell: RunCell, invocation: InvocationRef) =>
  cell.append([
    {
      type: 'model.message',
      aggregateId: cell.runId,
      payload: { kind: 'retired', invocation },
    },
  ]);

/**
 * Observe an accepted operation, cancelling it if the run unwinds from a user
 * stop: a confirmed cancel commits the `retired` row, so a resume starts anew.
 * An interrupt with no stop asked (the session closing) leaves the operation
 * for a resume to observe. A cancel that fails or outlasts its budget is logged
 * and leaves no row; the stop proceeds either way.
 */
export const observeBackground = (
  run: AgentRunShape,
  cell: RunCell,
  background: Background,
  resolved: BackgroundTurn,
  { invocation, operation, deadlineAtMs }: AcceptedOperation,
): Stream.Stream<TurnEvent, ModelError, SessionLog> => {
  const id = operation.providerResponseId;
  const retire = retireBackground(cell, invocation).pipe(
    Effect.catchCause((cause) =>
      run.logger.warn(
        `The background response ${id} was cancelled, but its retired row was not written; a resume observes it again.`,
        { data: cause },
      ),
    ),
  );
  const cancel = background.cancel(operation).pipe(
    Effect.timeout(BACKGROUND_CANCEL_TIMEOUT_MS),
    Effect.matchCauseEffect({
      onSuccess: () => retire,
      onFailure: (cause) =>
        run.logger.warn(
          `Could not cancel the stopped background response ${id}; it may keep running and billing until it finishes.`,
          { data: cause },
        ),
    }),
  );
  return background.observe(resolved, operation, deadlineAtMs).pipe(
    Stream.onExit((exit) =>
      Exit.hasInterrupts(exit)
        ? Effect.flatMap(
            Effect.flatMap(SessionLog, (log) => log.facts(run.runId)),
            (facts) => (facts?.stop == null ? Effect.void : cancel),
          ).pipe(Effect.orDie)
        : Effect.void,
    ),
  );
};

/**
 * Background work as the attempt's events: submit, and if the provider accepted
 * it rather than completing at once, commit the `accepted` row before `observe`
 * is called.
 */
export const submitAndObserve = (
  run: AgentRunShape,
  cell: RunCell,
  resolved: BackgroundTurn,
  invocation: InvocationRef,
  bound: BoundModel,
): Stream.Stream<TurnEvent, ModelError | InvokeError, SessionLog> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const background = bound.model.background;
      if (background === undefined) {
        return yield* new ModelError({
          kind: 'invalid-request',
          message:
            'The bound model resolved a background turn it cannot submit.',
        });
      }
      const submission = yield* background.submit(resolved);
      if (submission.kind === 'completed')
        return Stream.succeed<TurnEvent>({
          kind: 'completed',
          result: submission.result,
        });
      const accepted: AcceptedOperation = {
        kind: 'accepted',
        invocation,
        controls: resolved.controls,
        operation: submission.operation,
        deadlineAtMs:
          (yield* Clock.currentTimeMillis) + BACKGROUND_MAX_DURATION_MS,
      };
      yield* cell.append([
        { type: 'model.message', aggregateId: run.runId, payload: accepted },
      ]);
      return observeBackground(run, cell, background, resolved, accepted);
    }).pipe(Effect.withSpan('ModelInvoker.background')),
  );
