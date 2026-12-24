/**
 * The {@link Run} of `@texra-ai/worldline`: one activation of a run, as a
 * view over its session's rows. Its event and result readers share the
 * committed result of this activation. An interrupted read leaves the
 * session's own run alone.
 */
import { Context, Effect, Fiber, Stream } from 'effect';

import { awaitRunEnd, RunRegistry } from '@agent/runtime/runRegistry';
import { lifecycleAt } from '@agent/storage/runOwnership';
import { replayTrace } from '@controllers/session/runTrace';
import type { CommitOrdinal, DisplayRow, RunId } from '@shared/schemas';
import { emptyLiveText, textChunksSince } from '@shared/session/liveText';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { runViewOf, type SessionView } from '@shared/session/sessionView';
import { cachedOnSuccess } from '@utils/core/cachedOnSuccess';

import { RunFailure } from './errors.js';
import type { Run } from './sessions.js';

/** Read one activation, including the exact commit a remote reader must see. */
export const runResult = (runId: RunId, activation: CommitOrdinal) =>
  // A run with no end failed on what its fiber did (an end the store
  // refused), which the failure carries; one with none carries nothing.
  awaitRunEnd(runId, activation).pipe(
    Effect.mapError((error) =>
      error._tag === 'RunEndMissing'
        ? new RunFailure({ cause: error.cause, message: error.message })
        : new RunFailure({
            cause: error,
            message: `Run ${runId}'s end could not be read: ${error.message}`,
          }),
    ),
  );

/** The event stream can finish before the caller reads the result or
 * alongside that read. Share the work for this handle alone. A failed
 * database read can be tried again. */
export const runView = Effect.fnUntraced(function* (
  runId: RunId,
  activation: CommitOrdinal,
): Effect.fn.Return<Run, never, SessionLog | SessionViewAccess | RunRegistry> {
  const log = yield* SessionLog;
  const view = yield* SessionViewAccess;
  const result = yield* runResult(runId, activation).pipe(
    Effect.map(({ end }) => end),
    // The handle outlives this call, so its result keeps what it reads.
    Effect.provide(
      Context.pick(
        SessionLog,
        SessionViewAccess,
        RunRegistry,
      )(yield* Effect.context<SessionLog | SessionViewAccess | RunRegistry>()),
    ),
    cachedOnSuccess,
  );
  return {
    runId,
    activation,
    result,
    view: Stream.unwrap(
      Effect.gen(function* () {
        const current = (level: SessionView) =>
          level.cursor < activation ||
          runViewOf(level.listing, runId)?.activation === activation;
        if (!current(view.reader.current())) return Stream.empty;
        // A child can start, finish and disappear between two reads.
        // Its transcript cannot be a condition for seeing this run's end.
        yield* view.reader.subscribe([runId]);
        return view.whileCurrent(runId, current).pipe(
          Stream.filter(
            (level) =>
              level.cursor >= activation && level.subscriptions.has(runId),
          ),
          Stream.takeUntil(
            (level) =>
              runViewOf(level.listing, runId)?.standing.kind === 'ended',
          ),
        );
      }),
    ),
    events: Stream.unwrap(
      Effect.gen(function* () {
        const opened =
          log.now() >= activation
            ? yield* lifecycleAt(log, yield* log.facts(runId), activation)
            : undefined;
        if (opened && opened.activation?.commit !== activation)
          return Stream.fromEffectDrain(result);
        const selected = [
          { id: runId, fromSeq: (opened?.activation?.seq ?? 0) + 1 },
        ];
        const retained = (
          after: CommitOrdinal,
          through: CommitOrdinal,
        ): readonly DisplayRow[] | undefined =>
          log
            .recentRows(after, through)
            ?.filter((row) =>
              row.type === 'run.removed'
                ? row.runIds.includes(runId)
                : row.aggregateId === runId,
            );
        if (opened?.next) {
          const rows =
            retained(activation, opened.next.commit) ??
            (yield* log.transcripts(selected, 0, opened.next.commit));
          return replayTrace(
            Stream.succeed({ rows, chunks: [] }),
            activation,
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
            () => ({ cursor: activation, text: emptyLiveText() }),
            Effect.fnUntraced(function* (previous) {
              const cursor = log.now();
              if (cursor < activation) return [previous, []] as const;
              const text = log.liveText();
              let rows =
                cursor === previous.cursor
                  ? []
                  : retained(previous.cursor, cursor);
              if (!rows) {
                // A deletion can replace this run while a reader is slow.
                // The store then holds only the new run under this id.
                const start = (yield* log.facts(runId))?.start;
                if (!start || start.commit > activation)
                  return [previous, []] as const;
                rows = yield* log.transcripts(
                  selected,
                  previous.cursor,
                  cursor,
                );
              }
              const chunks = textChunksSince(previous.text, text, ids);
              return [{ cursor, text }, [{ rows, chunks }]] as const;
            }),
          ),
        );
        return replayTrace(inputs, activation).pipe(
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
