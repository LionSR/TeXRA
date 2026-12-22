/**
 * The two ways a running loop binds its model anew: a switch a person asked
 * of it, applied or refused at its next model boundary, whose row is appended
 * by the one fiber that holds the run's state; and the same model again, when
 * a person sends a failed turn once more.
 */
import { Effect, Exit, ScopedRef } from 'effect';

import type { FollowUpReader } from '@agent/followUp/FollowUpReader';
import { logRunError } from '@agent/trace/traceLogs';
import { withLogChannel } from '@logger/effectLog';
import {
  type BoundModel,
  ModelAccess,
} from '@agent/runtime/modelAccess/ModelAccess';
import type { CallFailure } from '@common/errors/agentErrors';
import { modelFailureOf } from '@common/errors/failureVerdict';
import type { ModelFailure } from '@shared/schemas';
import { configRow } from '@shared/session/runFacts';
import type { RunState } from '@shared/session/runState';

import type { CellError, RunCell } from '@shared/session/runHistory';
import { AgentRun, type AgentRunShape } from '../run/AgentRun';

/** Apply the model switch asked of the loop (the reader's, the latest asked):
 *  the `run.config` naming the new model, committed inside the rebind, so
 *  the new binding goes into force only once its row has. The newest
 *  `run.config` is the run's one model fact; the run state drops the old
 *  model's continuation with it. A switch the run cannot take (a model not
 *  registered, or one its routes cannot serve, since the settings changed
 *  after it was asked) is dropped and named in its trace. One a stop cuts
 *  short stays asked, and commits with the run's end. */
export const applyPendingModelSwitch = Effect.fn('toolUse.applyModelSwitch')(
  function* (
    cell: RunCell,
    reader: FollowUpReader,
  ): Effect.fn.Return<
    RunState,
    CellError | CallFailure,
    AgentRun | ModelAccess
  > {
    const run = yield* AgentRun;
    const access = yield* ModelAccess;
    const state = yield* cell.current;
    const model = reader.askedModel;
    // The run's model is its newest `run.config`, the run state's; the binding
    // is the resource bound for it. A switch to that model changes nothing.
    if (model === undefined || state.modelId === model) return state;
    const current = yield* ScopedRef.get(run.model);
    // Settings that cannot be read refuse the switch, as a route would.
    const refused = yield* access
      .switchRejection(model, current)
      .pipe(
        Effect.catchTag('RouteUnavailable', (error) =>
          Effect.succeed(error.message),
        ),
      );
    if (refused !== null) {
      const message = `The switch to ${model} was not applied: ${refused}`;
      yield* Effect.logWarning(message).pipe(withLogChannel('ModelSwitch'));
      run.logger.warn(message);
      return state;
    }
    let switched = state;
    yield* bindAgain(run, model, (next) =>
      Effect.map(
        cell.append([configRow(run.runId, run.config, next)]),
        (committed) => {
          switched = committed;
        },
      ),
    );
    return switched;
  },
  (applying, _cell, reader) => {
    const model = reader.askedModel;
    return Effect.onExit(applying, (exit) =>
      Effect.sync(() => {
        if (!Exit.hasInterrupts(exit)) reader.modelDecided(model);
      }),
    );
  },
);

/** Replace the run's binding with a new one of `model`, on the provider and
 *  for the use the run has. The ref masks its acquisition; a stop must still
 *  cut a bind in progress. `record` commits inside it, so the new binding
 *  goes into force only once its rows have. */
const bindAgain = <E>(
  run: AgentRunShape,
  model: string,
  record: (next: BoundModel) => Effect.Effect<void, E>,
) =>
  Effect.gen(function* () {
    const access = yield* ModelAccess;
    const { backend, textOnly } = yield* ScopedRef.get(run.model);
    yield* ScopedRef.set(
      run.model,
      access
        .bind({ modelId: model, backend, textOnly })
        .pipe(Effect.tap(record), Effect.interruptible),
    );
  });

/** Bind the run's own model again, with the credentials and settings as they
 *  stand now, for a turn a person sends after a failed one. A model that
 *  cannot be bound is that turn's failure, answered and shown as the
 *  invoker's are. */
export const rebindModel = Effect.fn('toolUse.rebindModel')(function* (
  run: AgentRunShape,
): Effect.fn.Return<ModelFailure | null, never, ModelAccess> {
  const { modelId, backend } = yield* ScopedRef.get(run.model);
  return yield* bindAgain(run, modelId, () => Effect.void).pipe(
    Effect.as(null),
    Effect.catch((error) => {
      const failure = modelFailureOf(error, backend);
      return logRunError(run.logger, { kind: 'model', failure }, error).pipe(
        Effect.as(failure),
      );
    }),
  );
});
