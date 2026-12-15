/**
 * The {@link Run} of `@texra-ai/worldline`: one activation of a run, as a
 * view over its session's rows. It is `(session, runId, activation)`, the
 * activation's commit, and holds nothing: the run is its registry's, which
 * a launch or resume hands it to before this is built
 * (`sessionPrograms.ts`), so a reader that leaves, or a handle nobody reads,
 * changes nothing about the run.
 */
import { HashMap, Context, Effect, Equivalence, Stream } from 'effect';

import { awaitRunEnd } from '@agent/runtime/runRegistry';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { replayTrace } from '@controllers/session/runTrace';
import {
  type CommitOrdinal,
  type RunId,
  type SessionViewInput,
} from '@shared/schemas';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { runViewOf, descendantRuns } from '@shared/session/sessionView';
import type { SessionView } from '@shared/session/sessionView';
import type { SubscribeTranscripts } from '@shared/session/sessionViewAccess';

import { RunFailure } from './errors.js';
import type { Run } from './sessions.js';

/** What an activation's view is read over: a session view's levels, and
 *  the subscription its reader keeps the run's transcripts on, for the
 *  reader's scope. A session handle's own view, or a window's view of a
 *  session elsewhere. */
export interface ActivationViewSource {
  readonly current: () => SessionView;
  readonly changes: Stream.Stream<SessionView>;
  readonly subscribe: SubscribeTranscripts;
}

/**
 * `Run.view` of `runId`'s activation at `activation`, for every reader of
 * it: the levels from the first that holds the activation, the run and its
 * transcript, to the first that holds the activation's durable outcome, or
 * shows the run gone. The transcript tier folds only for subscribed
 * aggregates: while the view is read, on a subscription of its own, the run and its
 * descendants are subscribed, taken before the first level is, so even an
 * ended run's one level holds its transcript; descendants join as the view
 * gains them.
 */
export function activationView(
  source: ActivationViewSource,
  runId: RunId,
  activation: CommitOrdinal,
): Stream.Stream<SessionView> {
  return Stream.unwrap(
    Effect.gen(function* () {
      // The run itself even before the view holds it.
      const idsOf = (level: SessionView) => {
        const tree = descendantRuns(level, runId);
        return tree.size ? [...tree.keys()] : [runId];
      };
      const setOf = (ids: readonly RunId[]) =>
        ids.map((id) => ({ id, fromSeq: 0 }));
      const subscribed = idsOf(source.current());
      const held = yield* source.subscribe(setOf(subscribed));
      const sameIds = Equivalence.Array(Equivalence.String);
      return source.changes.pipe(
        // The level replays on subscribe, and the view update lands the
        // activation's row and the subscription's replay asynchronously,
        // so a replayed level can predate them: the run absent, its
        // transcript not yet read, or a resumed run with the outcome of
        // the activation before.
        Stream.dropWhile(
          (level) =>
            level.cursor < activation ||
            !HashMap.has(level.runs, runId) ||
            !level.transcriptSeq.has(runId),
        ),
        // The first level holding this activation's durable outcome, or
        // showing the run removed, is the last element.
        Stream.takeUntil((level) => {
          const run = runViewOf(level, runId);
          return run === undefined || run.outcome != null;
        }),
        Stream.mapAccumEffect(
          () => subscribed,
          Effect.fnUntraced(function* (previous, level) {
            const ids = idsOf(level);
            if (!sameIds(previous, ids)) yield* held.set(setOf(ids));
            return [ids, [level]] as const;
          }),
        ),
      );
    }),
  );
}

/** The {@link Run} of `runId`'s activation at `activation` on `session`. */
export function runView(
  session: Context.Context<SessionServices>,
  runId: RunId,
  activation: CommitOrdinal,
): Run {
  const log = Context.get(session, SessionLog);
  const view = Context.get(session, SessionViewAccess);
  // A run with no end failed on what its fiber did (an end the store
  // refused), which the failure carries; one with none carries nothing.
  const result = awaitRunEnd(runId, activation).pipe(
    Effect.provide(session),
    Effect.mapError((error) =>
      error._tag === 'RunEndMissing'
        ? new RunFailure({ cause: error.cause, message: error.message })
        : new RunFailure({
            cause: error,
            message: `Run ${runId}'s end could not be read: ${error.message}`,
          }),
    ),
  );
  return {
    runId,
    activation,
    result,
    view: activationView(view, runId, activation),
    events: Stream.unwrap(
      Effect.gen(function* () {
        const { activation: first, next } = yield* log.lifecycle(
          runId,
          activation,
        );
        const fromSeq = first?.seq ?? 0;
        // A finished activation has both bounds. Only an open one needs
        // live text and a subscription to later commits.
        const inputs =
          next === null
            ? view.inputs({
                aggregates: [{ id: runId, fromSeq }],
                cursor: log.now(),
              })
            : Stream.make(
                (yield* log.transcripts(
                  [{ id: runId, fromSeq }],
                  next.commit,
                )).map((event): SessionViewInput => ({
                  _tag: 'event',
                  read: 'aggregate',
                  event,
                })),
              );
        return replayTrace({ inputs, log }, runId, activation, result);
      }).pipe(
        Effect.mapError(
          (cause) =>
            new RunFailure({
              cause,
              message: `Run ${runId}'s trace could not be read: ${cause.message}`,
            }),
        ),
      ),
    ),
  };
}
