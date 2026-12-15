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
  type LocalSnapshot,
  type DisplayRow,
  type SessionViewInput,
  type TranscriptSubscription,
} from '@shared/schemas';
import { Database, type DatabaseReadFailed } from '@shared/session/database';
import { emptyLiveText, textChunksSince } from '@shared/session/liveText';
import { SessionEvents } from '@shared/session/sessionEvents';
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
            const head = events.head();
            const anchor = fromCommit === 0 ? head : fromCommit;
            const initially = events.local();
            // A reader already at the head has the whole listing. Bound its
            // transcript read there too, so no child's rows can arrive
            // before a parent that the publisher has yet to hand it.
            const caughtUp = fromCommit !== 0 && fromCommit === head;
            const replay: SessionViewInput[] = caughtUp
              ? [
                  { _tag: 'local', ...initially },
                  { _tag: 'subscriptions', set: [...aggregates] },
                  ...(yield* requiredRead(
                    log.readTranscripts(aggregates, head),
                  )).map((event): SessionViewInput => ({
                    _tag: 'event',
                    read: 'aggregate',
                    event,
                  })),
                  {
                    _tag: 'drained',
                    cursor: head,
                    existence: { checkedAggregateIds: [], present: [] },
                  },
                ]
              : yield* readReplay(log, {
                  local: initially,
                  subscriptions: aggregates,
                });
            const subscribed = new Set(aggregates.map(({ id }) => id));
            /** What this view reads of a committed row: a listing kind of
             *  any aggregate, any row of a subscribed one. */
            const wanted = (row: DisplayRow) =>
              LISTED_KINDS.has(row.type) || subscribed.has(row.aggregateId);
            // The signal replays on subscribe, so the first step reads the
            // session as of now.
            const tail = events.changed({ transcripts: subscribed }).pipe(
              Stream.mapAccumEffect(
                () => ({
                  cursor: anchor,
                  first: true,
                  text: emptyLiveText(),
                  local: initially,
                }),
                Effect.fnUntraced(function* (previous) {
                  // The rows, text and local state are one synchronous read.
                  const nextText = events.liveText();
                  const here = events.local();
                  const from = previous.first
                    ? Math.max(anchor, head)
                    : previous.cursor;
                  const recent = events.since(from);
                  const cursor = recent.through;
                  const dropped = recent.from > from;
                  if (dropped)
                    yield* Effect.logWarning(
                      `A session view fell too far behind the publisher to be handed every batch; reading commits ${(previous.first ? anchor : from) + 1} to ${cursor} from the store.`,
                    ).pipe(withLogChannel('sessionInputs'));
                  const readFrom = previous.first ? anchor : from;
                  const readThrough = dropped ? cursor : from;
                  // A missed deletion may already have been collected.
                  // Reconcile against a complete listing on that rare path
                  // instead of tracking every run ever shown to each reader.
                  const recovery = dropped
                    ? [
                        yield* readReplay(log, {
                          local: here,
                          subscriptions: aggregates,
                        }),
                      ]
                    : [];
                  // Even after a replay, deliver changes absent from the
                  // listing (for example a follow-up that has been taken).
                  const stored =
                    readFrom < readThrough
                      ? yield* requiredRead(
                          log.readInputBatch(
                            [...subscribed],
                            readFrom,
                            readThrough,
                          ),
                        )
                      : [];
                  const rows = [
                    ...stored.filter(wanted),
                    ...recent.rows.filter(
                      (row) => row.commit > readThrough && wanted(row),
                    ),
                  ];
                  // A removal closes its run and the runs under it, which
                  // the marker names.
                  const closed = rows.flatMap((row) =>
                    row.type === 'run.removed'
                      ? row.runIds.map((id) => id)
                      : [],
                  );
                  const existence = {
                    checkedAggregateIds: closed,
                    present: [],
                  };
                  // The snapshot goes before the rows, as in the replay.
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
                    // Only a full listing still needs to publish its cursor.
                    (previous.first && !caughtUp)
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
                    },
                    batch.length === 0 ? [] : [...recovery, batch],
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
