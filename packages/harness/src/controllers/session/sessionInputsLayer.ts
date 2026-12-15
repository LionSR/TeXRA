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

import { logFailure } from '@logger/effectLog';
import {
  replayInputs,
  type LocalSnapshot,
  type DisplayRow,
  type ExistenceReconciliation,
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
            const anchor = fromCommit === 0 ? events.head() : fromCommit;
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
            // session as of now.
            const tail = events.changed.pipe(
              Stream.mapAccumEffect(
                () => ({
                  cursor: anchor,
                  first: true,
                  text: emptyLiveText(),
                  local: initially,
                  // Every aggregate this view was handed a row of.
                  shown: new Set(
                    replay.flatMap((input) =>
                      input._tag === 'event' ? [input.event.aggregateId] : [],
                    ),
                  ),
                }),
                Effect.fnUntraced(function* (previous) {
                  // One reading, in one step: no job runs in between.
                  const nextText = events.liveText();
                  const here = events.local();
                  const recent = events.since(previous.cursor);
                  const cursor = recent.through;
                  // The commits the publisher no longer keeps are read
                  // from the store: the stretch a view starts behind, and
                  // the one a view that ran late fell behind by. A job in
                  // that stretch may have removed a run whose deletion
                  // marker the store has since collected, so no row read
                  // back says so: the read checks every aggregate this view
                  // was shown, and one the store no longer holds leaves it.
                  const behind = recent.from > previous.cursor;
                  const checked = behind ? [...previous.shown] : [];
                  const stored = behind
                    ? yield* requiredRead(
                        log.readInputBatch(
                          aggregates.map(({ id }) => id),
                          previous.cursor,
                          recent.from,
                          checked,
                        ),
                      )
                    : { events: [], existence: { present: [] } };
                  const rows = [...stored.events, ...recent.rows].filter(
                    wanted,
                  );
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
