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
import { Context, Effect, Layer, Schedule, Stream } from 'effect';

import { logFailure, withLogChannel } from '@logger/effectLog';
import {
  replayInputs,
  type CommitOrdinal,
  type LocalSnapshot,
  type SessionViewInput,
  type TranscriptSubscription,
} from '@shared/schemas';
import { Database, type DatabaseReadFailed } from '@shared/session/database';
import {
  emptyLiveText,
  textChunksSince,
  type LiveText,
} from '@shared/session/liveText';
import { SessionEvents } from '@shared/session/sessionEvents';
import { SessionViewAccess } from '@shared/session/runHistory';
import { runViewOf } from '@shared/session/sessionView';
import {
  type WatchSession,
  observeSession,
} from '@shared/session/sessionViews';
import { makeSessionViewUpdater } from '@shared/session/sessionViewUpdate';
import { LISTED_KINDS } from './projections';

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

/** Load the listing and the requested transcripts from one snapshot. */
const readReplay = Effect.fnUntraced(function* (
  log: Context.Service.Shape<typeof Database>,
  read: {
    readonly local: LocalSnapshot;
    readonly subscriptions: readonly TranscriptSubscription[];
  },
) {
  const stored = yield* requiredRead(log.readReplay(read.subscriptions));
  return replayInputs({ ...read, ...stored });
});

export const sessionViewLayer = Layer.effect(
  SessionViewAccess,
  Effect.gen(function* () {
    const log = yield* Database;
    const events = yield* SessionEvents;
    const watch: WatchSession = ({ aggregates, cursor: fromCommit }) => {
      const subscribed = new Set(aggregates.map(({ id }) => id));
      return events.changed({ transcripts: subscribed }).pipe(
        Stream.mapAccumEffect(
          ():
            | { cursor: CommitOrdinal; text: LiveText; local: LocalSnapshot }
            | undefined => undefined,
          Effect.fnUntraced(function* (previous) {
            // The first signal arrives after registration. Capture rows, text
            // and local state together before yielding to a database read.
            const cursor = events.head();
            const text = events.liveText();
            const local = events.local();
            const from = previous?.cursor ?? fromCommit;
            const cold = !previous && (from === 0 || from > cursor);
            const recent =
              !cold && from < cursor ? events.since(from) : undefined;
            const missed = recent !== undefined && recent.from > from;
            if (missed && previous)
              yield* Effect.logWarning(
                `A session view fell too far behind the publisher to be handed every batch; reading commits ${from + 1} to ${cursor} from the store.`,
              ).pipe(withLogChannel('sessionInputs'));

            // A missed deletion may already have been collected. Reconcile
            // membership first, then recover facts absent from the listing.
            const batch: SessionViewInput[] =
              cold || missed
                ? yield* readReplay(log, { local, subscriptions: aggregates })
                : [];
            if (!cold && !missed) {
              if (!previous || !isDeepStrictEqual(previous.local, local))
                batch.push({ _tag: 'local', ...local });
              if (!previous) {
                // The reader has the listing through its own cursor.
                batch.push({ _tag: 'subscriptions', set: [...aggregates] });
                for (const event of yield* requiredRead(
                  log.reads.transcripts(aggregates, from),
                ))
                  batch.push({ _tag: 'event', read: 'aggregate', event });
              }
            }
            const rows = missed
              ? yield* requiredRead(
                  log.readInputBatch([...subscribed], from, cursor),
                )
              : (recent?.rows ?? []);
            for (const event of rows) {
              if (
                LISTED_KINDS.has(event.type) ||
                subscribed.has(event.aggregateId)
              )
                batch.push({ _tag: 'event', read: 'all', event });
            }
            for (const chunk of textChunksSince(
              previous?.text ?? emptyLiveText(),
              text,
              subscribed,
            ))
              batch.push(chunk);

            // Publish the cursor with its data, including the first replay.
            if (batch.length > 0 || cursor !== from)
              batch.push({ _tag: 'drained', cursor });
            return [
              { cursor, text, local },
              batch.length > 0 ? [batch] : [],
            ] as const;
          }),
        ),
      );
    };
    const { reader, applied, record } = yield* observeSession(
      watch,
      events.closed,
    );
    return {
      ...reader,
      watch,
      applied,
      record,
      latest: Effect.suspend(() => applied(events.head())),
      run: (id) => runViewOf(reader.current(), id),
      read: Effect.fnUntraced(function* (ids) {
        const cursor = events.head();
        const replay = yield* readReplay(log, {
          local: events.local(),
          subscriptions: ids.map((id) => ({ id, fromSeq: 0 })),
        });
        replay.push({ _tag: 'drained', cursor });
        return makeSessionViewUpdater().apply(replay);
      }),
    };
  }),
);
