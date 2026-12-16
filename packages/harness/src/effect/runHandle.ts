/**
 * The {@link Run} of `@texra-ai/worldline`: one activation of a run, as a
 * view over its session's rows. It is `(session, runId, activation)`, the
 * activation's commit, and holds nothing: the run is its registry's, which
 * a launch or resume hands it to before this is built
 * (`sessionPrograms.ts`), so a reader that leaves, or a handle nobody reads,
 * changes nothing about the run.
 */
import { HashMap, Context, Effect, Iterable, Stream } from 'effect';

import { awaitRunEnd, type RunRegistry } from '@agent/runtime/runRegistry';
import { replayTrace } from '@controllers/session/runTrace';
import {
  type CommitOrdinal,
  type RunId,
  type SessionViewInput,
} from '@shared/schemas';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import {
  runViewOf,
  descendantRuns,
  changedRunIds,
} from '@shared/session/sessionView';
import type { SessionView } from '@shared/session/sessionView';
import type { LiveSessionView } from '@shared/session/sessionViews';

import { RunFailure } from './errors.js';
import type { Run } from './sessions.js';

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
function activationView(
  source: LiveSessionView,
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
      let previous = source.current();
      let ids = idsOf(previous);
      const held = yield* source.subscribe(ids);
      let ready = ids.every((id) => previous.transcriptSeq.has(id));
      return source.changes.pipe(
        // A replay can still show the preceding activation. A removed run
        // has no transcript to wait for once the view passes its activation.
        Stream.dropWhile((level) => level.cursor < activation),
        Stream.filterEffect((level) => {
          if (!HashMap.has(level.runs, runId)) return Effect.succeed(true);
          const before = previous;
          previous = level;
          const changes = changedRunIds(before, level);
          // A previous reader's unsubscribe can still be in flight when
          // this reader subscribes. It can drop a transcript without
          // changing the tree, even in the batch that ends the run.
          if (
            changes &&
            ready &&
            (before.transcriptSeq === level.transcriptSeq ||
              !Iterable.some(
                changes,
                (id) =>
                  before.transcriptSeq.has(id) && !level.transcriptSeq.has(id),
              ))
          )
            return Effect.succeed(true);
          // Another reader may already hold just the parent. Even a finished
          // run must wait for the full selection before its last publication.
          if (!changes) ids = idsOf(level);
          ready = ids.every((id) => level.transcriptSeq.has(id));
          return !changes
            ? Effect.as(held.set(ids), ready)
            : Effect.succeed(ready);
        }),
        Stream.takeUntil((level) => {
          const run = runViewOf(level, runId);
          return run === undefined || run.outcome != null;
        }),
      );
    }),
  );
}

/** The {@link Run} of `runId`'s activation at `activation` on `session`. */
export function runView(
  session: Context.Context<SessionLog | SessionViewAccess | RunRegistry>,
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
            ? view.watch({
                aggregates: [{ id: runId, fromSeq }],
                cursor: log.now(),
              })
            : Stream.make(
                (yield* log.transcripts(
                  [{ id: runId, fromSeq }],
                  0,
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
