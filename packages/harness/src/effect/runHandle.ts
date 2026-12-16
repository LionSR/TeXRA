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
import { lifecycleAt } from '@agent/storage/runOwnership';
import { replayTrace } from '@controllers/session/runTrace';
import type { CommitOrdinal, DisplayRow, RunId } from '@shared/schemas';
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

/** Subscribe to the activation and its descendants while a reader is
 * present. A late reader can still see the outcome until the id belongs
 * to a new activation or a new run. */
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
      const current = (level: SessionView) => {
        const run = runViewOf(level.listing, runId);
        return !run || (run.activation ?? run.createdAt) <= activation;
      };
      if (!current(previous)) return Stream.empty;
      let ids = idsOf(previous);
      const held = yield* source.subscribe(ids);
      let ready: boolean | undefined;

      return source.changes.pipe(
        // A replay can still show the preceding activation. A removed run
        // has no transcript to wait for once the view passes its activation.
        Stream.dropWhile((level) => level.cursor < activation),
        Stream.takeWhile(current),
        Stream.filterEffect((level) => {
          if (!HashMap.has(level.listing.runs, runId))
            return Effect.succeed(true);
          const before = previous;
          previous = level;
          const changes = changedRunIds(before.listing, level.listing);
          // An earlier reader may have unsubscribed while this subscription
          // was opening. Even an ended run needs the complete selection.
          if (
            changes &&
            ready !== undefined &&
            before.subscriptions === level.subscriptions
          )
            return Effect.succeed(ready);
          if (!changes) ids = idsOf(level);
          ready = ids.every((id) => level.subscriptions.has(id));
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
