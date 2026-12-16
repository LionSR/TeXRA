/**
 * The {@link Run} of `@texra-ai/worldline`: one activation of a run, as a
 * view over its session's rows. Its event and result readers share the
 * committed result of this activation. An interrupted read leaves the
 * session's own run alone.
 */
import {
  HashMap,
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  Stream,
} from 'effect';

import { awaitRunEnd, type RunRegistry } from '@agent/runtime/runRegistry';
import { replayTrace } from '@controllers/session/runTrace';
import { type CommitOrdinal, type RunId } from '@shared/schemas';
import { emptyLiveText, textChunksSince } from '@shared/session/liveText';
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
        const tree = descendantRuns(level.listing, runId);
        return tree.size ? [...tree.keys()] : [runId];
      };
      let previous = source.current();
      let ids = idsOf(previous);
      const held = yield* source.subscribe(ids);
      let ready = false;

      return source.changes.pipe(
        // A replay can still show the preceding activation. A removed run
        // has no transcript to wait for once the view passes its activation.
        Stream.dropWhile((level) => level.cursor < activation),
        Stream.filterEffect((level) => {
          if (!HashMap.has(level.listing.runs, runId))
            return Effect.succeed(true);
          const before = previous;
          previous = level;
          const changes = changedRunIds(before.listing, level.listing);
          // An earlier reader may have unsubscribed while this subscription
          // was opening. Even an ended run needs the complete selection.
          if (changes && ready && before.transcriptSeq === level.transcriptSeq)
            return Effect.succeed(true);
          if (!changes) ids = idsOf(level);
          ready = ids.every((id) => HashMap.has(level.transcriptSeq, id));
          return changes
            ? Effect.succeed(ready)
            : Effect.as(held.set(ids), ready);
        }),
        Stream.takeUntil((level) => {
          const run = runViewOf(level.listing, runId);
          return run === undefined || run.outcome != null;
        }),
      );
    }),
  );
}

type RunSession = Context.Context<SessionLog | SessionViewAccess | RunRegistry>;

/** Read one activation, including the exact commit a remote reader must see. */
export function runResult(
  session: RunSession,
  runId: RunId,
  activation: CommitOrdinal,
) {
  // A run with no end failed on what its fiber did (an end the store
  // refused), which the failure carries; one with none carries nothing.
  return awaitRunEnd(runId, activation).pipe(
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
}

/** The event stream can finish before the caller reads the result or
 * alongside that read. Share the work for this handle alone. A failed
 * database read can be tried again. */
export const runView = Effect.fnUntraced(function* (
  session: RunSession,
  runId: RunId,
  activation: CommitOrdinal,
): Effect.fn.Return<Run> {
  const log = Context.get(session, SessionLog);
  const view = Context.get(session, SessionViewAccess);
  const result = yield* runResult(session, runId, activation).pipe(
    Effect.map(({ end }) => end),
    Effect.cachedWithTTL((exit) =>
      Exit.isSuccess(exit) ? Duration.infinity : Duration.zero,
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
        const activationSeq = first?.seq ?? 0;
        const selected = [{ id: runId, fromSeq: activationSeq + 1 }];
        if (next !== null) {
          const rows = yield* log.transcripts(selected, 0, next.commit);
          return replayTrace(
            Stream.succeed({ rows, chunks: [] }),
            activationSeq,
          ).pipe(Stream.onEnd(result));
        }
        // Subscribe before the first read. When the activation leaves
        // without an end, take one last read and report its failure after
        // delivering every event that reached storage.
        const ending = yield* Effect.forkScoped(result);
        const ids = new Set([runId]);
        const inputs = log.changed({ runId, kind: 'transcript' }).pipe(
          Stream.merge(Stream.fromEffect(Effect.as(Fiber.await(ending), null))),
          Stream.takeUntil((signal) => signal === null),
          Stream.mapAccumEffect(
            () => ({ cursor: 0, text: emptyLiveText() }),
            Effect.fnUntraced(function* (previous) {
              const cursor = log.now();
              const text = log.liveText();
              const recent =
                previous.cursor !== 0 && cursor > previous.cursor
                  ? log.since(previous.cursor)
                  : undefined;
              const rows =
                cursor === previous.cursor
                  ? []
                  : recent && recent.from === previous.cursor
                    ? recent.rows.filter((row) => row.aggregateId === runId)
                    : yield* log.transcripts(selected, previous.cursor, cursor);
              const chunks = textChunksSince(previous.text, text, ids);
              return [{ cursor, text }, [{ rows, chunks }]] as const;
            }),
          ),
        );
        return replayTrace(inputs, activationSeq).pipe(
          Stream.onEnd(Fiber.join(ending)),
        );
      }),
    ).pipe(
      Stream.mapError((cause) =>
        cause._tag === 'RunFailure'
          ? cause
          : new RunFailure({
              cause,
              message: `Run ${runId}'s trace could not be read: ${cause.message}`,
            }),
      ),
    ),
  };
});
