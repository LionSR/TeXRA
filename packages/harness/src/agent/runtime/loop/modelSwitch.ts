/**
 * A model switch a person asked of a running loop, applied or refused by the
 * tool-use loop at its next model boundary: the row that records it is
 * appended by the one fiber that holds the run's state.
 */
import { Effect, Exit, ScopedRef } from 'effect';

import type { FollowUpReader } from '@agent/followUp/FollowUpReader';
import { withLogChannel } from '@logger/effectLog';
import { ModelAccess } from '@agent/runtime/modelAccess/ModelAccess';
import { configRow } from '@shared/session/runFacts';
import type { RunState } from '@shared/session/runState';

import type { CellError, RunCell } from '@shared/session/runHistory';
import type { CallFailure } from '../modelAccess/failureInfo';
import { AgentRun } from '../run/AgentRun';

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
    // The ref masks its acquisition; a stop must still cut a bind in
    // progress. The rows commit inside it, so the new binding goes into
    // force only once they have.
    yield* ScopedRef.set(
      run.model,
      Effect.gen(function* () {
        const next = yield* access.bind({
          modelId: model,
          backend: current.backend,
          textOnly: current.textOnly,
        });
        switched = yield* cell.append([configRow(run.runId, run.config, next)]);
        return next;
      }).pipe(Effect.interruptible),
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
