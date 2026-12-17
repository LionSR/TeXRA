/**
 * A session view's inputs: the replay, read from the store, then one step
 * per change the publisher signals. A step reads what the publisher holds
 * (the rows committed since the last step, its live text, its local facts)
 * at once, so the three agree: a row and the text it closed never reach
 * this reader apart, and a row committed before a chunk comes before it.
 */
// Node imports
import { isDeepStrictEqual } from 'node:util';

// Third-party imports
import { Effect, Layer, Schedule, Stream } from 'effect';

import { logFailure, withLogChannel } from '@logger/effectLog';
import {
  replayInputs,
  type CommitOrdinal,
  type SessionSubscription,
} from '@shared/schemas';
import { Database, type DatabaseReadFailed } from '@shared/session/database';
import { emptyLiveText, textChunksSince } from '@shared/session/liveText';
import { isListed, SessionEvents } from '@shared/session/sessionEvents';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  type WatchSession,
  observeSession,
} from '@shared/session/sessionViews';
import { makeSessionViewUpdater } from '@shared/session/sessionViewUpdate';

/**
 * A read the view cannot continue without. A failure is logged and retried
 * with backoff, so a transient one (a busy database, an I/O hiccup) costs a
 * delay rather than the session's view; one that persists ends the view's
 * updates, which fails every reader of the view's changes at that boundary.
 */
const logReplayRetry = logFailure(
  'sessionInputs',
  'Session view read failed; retrying',
);
const replayRetry = Schedule.exponential('50 millis').pipe(
  Schedule.upTo({ times: 5 }),
  Schedule.tap(({ input }) => logReplayRetry(input)),
);
/** Retry transient database errors before reporting a failed read. */
export const requiredRead = <A>(
  read: Effect.Effect<A, DatabaseReadFailed>,
): Effect.Effect<A> =>
  read.pipe(
    Effect.retry(replayRetry),
    Effect.tapError(
      logFailure(
        'sessionInputs',
        'Session view read failed after five retries',
      ),
    ),
    Effect.orDie,
  );

export const sessionViewLayer = Layer.effect(
  SessionViewAccess,
  Effect.gen(function* () {
    const log = yield* Database;
    const events = yield* SessionEvents;
    const sample = () => ({
      cursor: events.head(),
      text: events.liveText(),
      local: events.local(),
    });
    const readReplay = Effect.fnUntraced(function* (
      subscription: SessionSubscription,
      previous?: CommitOrdinal,
    ) {
      const { state, ...stored } = yield* requiredRead(
        log.readReplay(subscription, previous, sample),
      );
      return {
        state,
        batch: replayInputs({ local: state.local, ...stored }),
      };
    });
    // Local writes wait for every commit. A remote window needs a cursor
    // with its data and the first replay, never a progress-only message.
    const watch =
      (follow: 'commits' | 'listing'): WatchSession =>
      (requested) => {
        // After a repair even the rows preceding the cursor can differ.
        const subscription =
          requested.revision === log.revision
            ? requested
            : {
                cursor: 0,
                aggregates: requested.aggregates.map(({ id }) => ({
                  id,
                  fromSeq: 0,
                })),
              };
        const { aggregates, cursor: fromCommit } = subscription;
        const subscribed = new Set(aggregates.map(({ id }) => id));
        return events.changed({ transcripts: subscribed, follow }).pipe(
          Stream.mapAccumEffect(
            (): ReturnType<typeof sample> | undefined => undefined,
            Effect.fnUntraced(function* (previous) {
              const current = sample();
              const from = previous?.cursor ?? fromCommit;
              const cold = !previous && (from === 0 || from > current.cursor);
              const recent = cold
                ? undefined
                : events.recentRows(from, current.cursor);
              const missed = recent === undefined;
              // A gap in transcript output alone cannot invalidate the listing.
              const replay = cold || (missed && from < events.listingHead());
              if (replay && previous)
                yield* Effect.logWarning(
                  `A session view fell too far behind the publisher to be handed every batch; refreshing the listing and selected transcripts after commit ${from}.`,
                ).pipe(withLogChannel('sessionInputs'));

              // A replay can wait for a write. Mark the rows with the cursor
              // and live state of their actual read, including that write.
              const stored = replay
                ? yield* readReplay(subscription, previous?.cursor)
                : undefined;
              const state = stored?.state ?? current;
              const batch = stored?.batch ?? [];
              const { cursor, text, local } = state;
              if (!stored) {
                if (!previous || !isDeepStrictEqual(previous.local, local))
                  batch.push({ _tag: 'local', ...local });
                if (!previous)
                  batch.push({ _tag: 'subscriptions', set: [...aggregates] });
                if (!previous || missed) {
                  // Start each transcript at its requested sequence, or pick
                  // up after the last complete batch of an existing reader.
                  for (const event of yield* requiredRead(
                    log.reads.transcripts(
                      aggregates,
                      previous?.cursor ?? 0,
                      missed ? cursor : from,
                    ),
                  ))
                    batch.push({ _tag: 'event', read: 'aggregate', event });
                }
                for (const event of recent ?? []) {
                  if (isListed(event) || subscribed.has(event.aggregateId))
                    batch.push({ _tag: 'event', read: 'all', event });
                }
              }
              for (const chunk of textChunksSince(
                previous?.text ?? emptyLiveText(),
                text,
                subscribed,
              ))
                batch.push(chunk);

              // Publish the cursor with its data, including the first replay.
              if (batch.length > 0 || (follow === 'commits' && cursor !== from))
                batch.push({ _tag: 'drained', cursor });
              return [state, batch.length > 0 ? [batch] : []] as const;
            }),
          ),
        );
      };
    const { reader, applied, runPage, ...queries } = yield* observeSession(
      watch('commits'),
      events.closed,
    );
    const listed = Effect.suspend(() => applied(events.listingHead()));
    return {
      ...queries,
      latest: Effect.map(listed, (snapshot) => snapshot.listing),
      runPage: (offset, limit) =>
        Effect.map(listed, () => runPage(offset, limit)),
      reader: {
        ...reader,
        head: events.head,
        eventBatches: events.eventBatches,
        historyId: log.historyId,
        watch: watch('listing'),
        applied,
        read: Effect.fnUntraced(function* (ids) {
          const { state, batch } = yield* readReplay({
            cursor: 0,
            aggregates: ids.map((id) => ({ id, fromSeq: 0 })),
          });
          batch.push({ _tag: 'drained', cursor: state.cursor });
          return makeSessionViewUpdater().apply(batch).view;
        }),
      },
    };
  }),
);
