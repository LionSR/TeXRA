/**
 * Read durable events before the live text that follows them. The replay
 * reads the store; after it the rows come from the publisher's batches as
 * each job commits. Each step reads what the publisher holds beside the
 * rows (its live text, its local facts) first, then the batches published
 * by then, so a row committed before a chunk (the publisher takes both in
 * its own order) reaches this reader first.
 */
// Node imports
import { isDeepStrictEqual } from 'node:util';

// Third-party imports
import { Context, Effect, Exit, Layer, PubSub, Schedule, Stream } from 'effect';

import { logFailure, withLogChannel } from '@logger/effectLog';
import {
  replayInputs,
  type LocalSnapshot,
  type DisplayRow,
  type ExistenceReconciliation,
  type SessionViewInput,
  type TranscriptSubscription,
} from '@shared/schemas';
import { Database, type DatabaseReadFailed } from '@shared/session/database';
import { NO_LIVE_TEXT, textChunksSince } from '@shared/session/liveText';
import {
  SessionEvents,
  type CommittedBatch,
} from '@shared/session/sessionEvents';
import { SessionInputs } from '@shared/session/sessionInputs';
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
const requiredRead = <A>(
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

/** The session's view and a cold read of a project start with the same replay. */
export const readReplay = Effect.fnUntraced(function* (
  log: Context.Service.Shape<typeof Database>,
  read: {
    readonly local: LocalSnapshot;
    readonly subscriptions: readonly TranscriptSubscription[];
  },
) {
  const stored = yield* requiredRead(log.readReplay(read.subscriptions));
  return replayInputs({ ...read, ...stored });
});

export const sessionInputsLayer = Layer.effect(
  SessionInputs,
  Effect.gen(function* () {
    const log = yield* Database;
    const events = yield* SessionEvents;
    return {
      read: ({ aggregates, cursor: fromCommit }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            // Before the head is read: every batch past it reaches the
            // subscription.
            const batches = yield* events.subscribe;
            const head = events.head();
            const anchor = fromCommit === 0 ? head : fromCommit;
            const initially = events.local();
            const replay = yield* readReplay(log, {
              local: initially,
              subscriptions: aggregates,
            });
            const subscribed = new Set(aggregates.map(({ id }) => id));
            /** What this view reads of a committed row: a listing kind of
             *  any aggregate, any row of a subscribed one. */
            const wanted = (row: DisplayRow) =>
              LISTED_KINDS.has(row.type) || subscribed.has(row.aggregateId);
            // The signal replays on subscribe, so the first step reads the
            // text and the local facts as of now.
            const tail = events.changed.pipe(
              // A signal carries no data: the next step reads what the
              // publisher holds and takes its batches. Retain one pending
              // step, not a backlog.
              Stream.buffer({ capacity: 1, strategy: 'dropping' }),
              Stream.mapAccumEffect(
                () => ({
                  cursor: anchor,
                  first: true,
                  text: NO_LIVE_TEXT,
                  local: initially,
                  // Every aggregate this view was handed a row of.
                  shown: new Set(
                    replay.flatMap((input) =>
                      input._tag === 'event' ? [input.event.aggregateId] : [],
                    ),
                  ),
                }),
                Effect.fnUntraced(function* (previous) {
                  // Text first, then the batches: a row committed before a
                  // chunk was published before the chunk reached the text.
                  const nextText = events.liveText();
                  const here = events.local();
                  const from = previous.first
                    ? Math.max(anchor, head)
                    : previous.cursor;
                  const taken = (yield* PubSub.takeUpTo(
                    batches,
                    Number.MAX_SAFE_INTEGER,
                  )).flatMap((take): readonly CommittedBatch[] =>
                    Exit.isExit(take) ? [] : take,
                  );
                  const cursor = Math.max(
                    from,
                    ...taken.map(({ through }) => through),
                  );
                  // What the publisher did not hand this view is read from
                  // the store: the stretch it starts behind the publisher,
                  // by the first step, and every commit through the last
                  // batch taken when the publisher dropped the batches
                  // before the first (this view fell too far behind).
                  const dropped = (taken.at(0)?.from ?? from) > from;
                  if (dropped)
                    yield* Effect.logWarning(
                      `A session view fell too far behind the publisher to be handed every batch; reading commits ${(previous.first ? anchor : from) + 1} to ${cursor} from the store.`,
                    ).pipe(withLogChannel('sessionInputs'));
                  const readFrom = previous.first ? anchor : from;
                  const readThrough = dropped ? cursor : from;
                  // A dropped batch may have removed a run whose deletion
                  // marker the store has since collected, so no row read
                  // back says so: the read checks every aggregate this view
                  // was shown, and one the store no longer holds leaves it.
                  const checked = dropped ? [...previous.shown] : [];
                  const stored =
                    readFrom < readThrough
                      ? yield* requiredRead(
                          log.readInputBatch(
                            aggregates.map(({ id }) => id),
                            readFrom,
                            readThrough,
                            checked,
                          ),
                        )
                      : {
                          events: [],
                          existence: { present: [] },
                        };
                  const rows = [
                    ...stored.events.filter(wanted),
                    ...taken.flatMap(({ rows }) =>
                      rows.filter(
                        (row) => row.commit > readThrough && wanted(row),
                      ),
                    ),
                  ];
                  for (const row of rows) previous.shown.add(row.aggregateId);
                  // A removal closes its run and the runs under it, which
                  // the marker names.
                  const closed = rows.flatMap((row) =>
                    row.type === 'run.removed'
                      ? row.runIds.map((id) => id)
                      : [],
                  );
                  const existence: ExistenceReconciliation = {
                    ...stored.existence,
                    checkedAggregateIds: [...checked, ...closed],
                  };
                  // The snapshot was read before the rows: it goes before
                  // them, as in the replay.
                  const changed: SessionViewInput[] = isDeepStrictEqual(
                    previous.local,
                    here,
                  )
                    ? []
                    : [{ _tag: 'local', ...here }];
                  const inputs: SessionViewInput[] = textChunksSince(
                    previous.text,
                    nextText,
                    subscribed,
                  );
                  if (
                    changed.length > 0 ||
                    inputs.length > 0 ||
                    rows.length > 0 ||
                    cursor !== previous.cursor ||
                    // The first step publishes the anchor: the replay
                    // reconciles existence but moves no cursor.
                    previous.first
                  ) {
                    // The marker closes the read on the service socket.
                    inputs.push({ _tag: 'drained', cursor, existence });
                  }
                  const batch: SessionViewInput[] = [
                    ...changed,
                    ...rows.map((event): SessionViewInput => ({
                      _tag: 'event',
                      read: 'all',
                      event,
                    })),
                    ...inputs,
                  ];
                  return [
                    {
                      cursor,
                      first: false,
                      text: nextText,
                      local: here,
                      shown: previous.shown,
                    },
                    batch.length === 0 ? [] : [batch],
                  ] as const;
                }),
              ),
            );
            return Stream.concat(Stream.make(replay), tail);
          }),
        ),
    };
  }),
);
