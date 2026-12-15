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
            const initially = events.local();
            const cold = fromCommit === 0 || fromCommit > head;
            const replay = cold
              ? yield* readReplay(log, {
                  local: initially,
                  subscriptions: aggregates,
                })
              : undefined;
            const subscribed = new Set(aggregates.map(({ id }) => id));
            // The signal replays on subscribe, so the first step reads the
            // session as of now.
            const tail = events.changed({ transcripts: subscribed }).pipe(
              Stream.mapAccumEffect(
                () => ({
                  cursor: cold ? head : fromCommit,
                  first: true,
                  text: emptyLiveText(),
                  local: initially,
                }),
                Effect.fnUntraced(function* (previous) {
                  // The rows, text and local state are one synchronous read.
                  const nextText = events.liveText();
                  const here = events.local();
                  const from = previous.cursor;
                  const recent = events.since(from);
                  const cursor = recent.through;
                  const batches: SessionViewInput[][] = [];
                  const batch: SessionViewInput[] = [];
                  let rows = recent.rows;
                  if (recent.from > from) {
                    // A missed deletion may already have been collected.
                    // Reconcile existence, then deliver changes absent from
                    // the listing, such as a message taken while offline.
                    if (!previous.first || cold)
                      yield* Effect.logWarning(
                        `A session view fell too far behind the publisher to be handed every batch; reading commits ${from + 1} to ${cursor} from the store.`,
                      ).pipe(withLogChannel('sessionInputs'));
                    batches.push(
                      yield* readReplay(log, {
                        local: here,
                        subscriptions: aggregates,
                      }),
                    );
                    rows = yield* requiredRead(
                      log.readInputBatch([...subscribed], from, cursor),
                    );
                  } else if (previous.first && !cold) {
                    // The reader has the listing through its own cursor.
                    // Read the transcripts only that far. Newer rows below
                    // then arrive once, with parents before their children.
                    batch.push(
                      { _tag: 'local', ...here },
                      { _tag: 'subscriptions', set: [...aggregates] },
                    );
                    for (const event of yield* requiredRead(
                      log.readTranscripts(aggregates, from),
                    ))
                      batch.push({ _tag: 'event', read: 'aggregate', event });
                  } else if (!isDeepStrictEqual(previous.local, here)) {
                    batch.push({ _tag: 'local', ...here });
                  }
                  for (const event of rows) {
                    if (
                      LISTED_KINDS.has(event.type) ||
                      subscribed.has(event.aggregateId)
                    )
                      batch.push({ _tag: 'event', read: 'all', event });
                  }
                  const inputs: SessionViewInput[] = textChunksSince(
                    previous.text,
                    nextText,
                    subscribed,
                  );
                  for (const chunk of inputs) batch.push(chunk);
                  if (previous.first || batch.length > 0 || cursor !== from) {
                    // The marker closes the read on the service socket.
                    batch.push({ _tag: 'drained', cursor });
                    batches.push(batch);
                  }
                  return [
                    {
                      cursor,
                      first: false,
                      text: nextText,
                      local: here,
                    },
                    batches,
                  ] as const;
                }),
              ),
            );
            return replay === undefined
              ? tail
              : Stream.concat(Stream.make(replay), tail);
          }),
        ),
    };
  }),
);
