/**
 * Read durable events before the live text that follows them. The replay
 * reads the store; after it the rows come from the publisher's batches as
 * each job commits. Each step captures the text first, then the batches
 * published by then, so a row committed before a chunk (the publisher
 * applies chunks in its order) reaches this reader first.
 */
// Node imports
import { isDeepStrictEqual } from 'node:util';

// Third-party imports
import {
  Context,
  Effect,
  Exit,
  Layer,
  PubSub,
  Schedule,
  Stream,
  SubscriptionRef,
} from 'effect';

import { logFailure, withLogChannel } from '@logger/effectLog';
import {
  replayInputs,
  type LocalSnapshot,
  type RunId,
  type DisplayRow,
  type SessionViewInput,
  type StreamKind,
  type TextChunk,
  type TranscriptSubscription,
} from '@shared/schemas';
import { Database, type DatabaseReadFailed } from '@shared/session/database';
import {
  SessionEvents,
  type CommittedBatch,
} from '@shared/session/sessionEvents';
import { SessionInputs } from '@shared/session/sessionInputs';
import { LISTED_KINDS } from './projections';

/**
 * What this process knows that the events cannot say: the runs a launch
 * here holds (`runsHere`, written by the session's run registry) and the
 * requests they wait on a person for (`requests`, written by the session's
 * approvals). A level in a `SubscriptionRef`, which replays its current
 * value on subscribe, so this reader loses nothing between a snapshot and
 * its changes.
 */
export class LocalRuntimeSource extends Context.Service<
  LocalRuntimeSource,
  {
    readonly ref: SubscriptionRef.SubscriptionRef<LocalSnapshot>;
  }
>()('@texra-ai/worldline/session/LocalRuntimeSource') {
  static readonly layer = Layer.effect(
    LocalRuntimeSource,
    Effect.map(
      SubscriptionRef.make<LocalSnapshot>({ runsHere: [], requests: [] }),
      (ref) => ({ ref }),
    ),
  );
}

/** An immutable append and its preceding text, shared by successive reads. */
export interface InflightTextChunk {
  readonly previous: InflightTextChunk | undefined;
  readonly text: string;
  readonly length: number;
  /** A model's stream: what its row shows; a card's output has none. */
  readonly kind?: StreamKind;
  /** The stream ended with nothing to fill its row (`stream.end`). */
  readonly ended?: true;
}

/** Each run's streaming rows, by row id, each at its current chunk tail. */
export type InflightText = ReadonlyMap<
  RunId,
  ReadonlyMap<string, InflightTextChunk>
>;

/** The text `chunk` holds past `tail`, from the tail's length when `chunk`
 *  extends it, else the whole chain from 0 (no tail, or a new chain). */
export function textSince(
  chunk: InflightTextChunk,
  tail?: InflightTextChunk,
): { readonly from: number; readonly text: string } {
  const parts: string[] = [];
  let at: InflightTextChunk | undefined = chunk;
  while (at !== undefined && at !== tail) {
    parts.push(at.text);
    at = at.previous;
  }
  return {
    from: at === tail ? (tail?.length ?? 0) : 0,
    text: parts.toReversed().join(''),
  };
}

/**
 * The in-flight text per streaming row, by run and row id, a level like
 * {@link LocalRuntimeSource}: this reader derives suffixes from successive
 * chunk tails after reading the events committed before them, and a webview
 * receives the ordered inputs without building another copy of the text.
 */
export class TextChunkSource extends Context.Service<
  TextChunkSource,
  {
    readonly ref: SubscriptionRef.SubscriptionRef<InflightText>;
  }
>()('@texra-ai/worldline/session/TextChunkSource') {
  static readonly layer = Layer.effect(
    TextChunkSource,
    Effect.map(SubscriptionRef.make<InflightText>(new Map()), (ref) => ({
      ref,
    })),
  );
}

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
    const local = yield* LocalRuntimeSource;
    const text = yield* TextChunkSource;
    return {
      read: ({ aggregates, cursor: fromCommit }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            // Both before the head is read: every batch past it reaches
            // them, one to wake this reader, one to take the batches from.
            const wake = yield* events.subscribe;
            const batches = yield* events.subscribe;
            const head = events.head();
            const anchor = fromCommit === 0 ? head : fromCommit;
            const initially = yield* SubscriptionRef.get(local.ref);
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
            // Every level replays on subscribe, so the first step captures
            // the text and the local state as of now.
            const wakes = Stream.mergeAll<unknown, never, never>(
              [
                Stream.flattenTake(Stream.fromSubscription(wake)),
                SubscriptionRef.changes(local.ref),
                subscribed.size === 0
                  ? Stream.empty
                  : SubscriptionRef.changes(text.ref),
              ],
              { concurrency: 3 },
            );
            const tail = wakes.pipe(
              // Wakeups carry no data: the next step takes every source's
              // current state. Retain one pending step, not a backlog.
              Stream.buffer({ capacity: 1, strategy: 'dropping' }),
              Stream.mapAccumEffect(
                () => ({
                  cursor: anchor,
                  first: true,
                  text: new Map() as InflightText,
                  local: initially,
                }),
                Effect.fnUntraced(function* (previous) {
                  // Text first, then the batches: a row committed before a
                  // chunk was published before the chunk reached the text.
                  const nextText = yield* SubscriptionRef.get(text.ref);
                  const here = yield* SubscriptionRef.get(local.ref);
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
                    ...taken.flatMap(({ rows }) =>
                      rows.filter(
                        (row) => row.commit > readThrough && wanted(row),
                      ),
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
                  // The snapshot was read before the rows: it goes before
                  // them, as in the replay.
                  const changed: SessionViewInput[] = isDeepStrictEqual(
                    previous.local,
                    here,
                  )
                    ? []
                    : [{ _tag: 'local', ...here }];
                  const inputs: SessionViewInput[] = textChunks(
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

/** The text each row gained since `held`, this reader's captured tail:
 *  only the appends since it, or the whole row when a replacement row
 *  started a new chain; with a stream's kind, and its end once it ended. */
function textChunks(
  held: InflightText,
  next: InflightText,
  subscribed: ReadonlySet<RunId>,
): TextChunk[] {
  const chunks: TextChunk[] = [];
  for (const [runId, rows] of next) {
    if (!subscribed.has(runId)) continue;
    const heldRows = held.get(runId);
    for (const [rowId, value] of rows) {
      const tail = heldRows?.get(rowId);
      if (value === tail) continue;
      const { from, text } = textSince(value, tail);
      const { length: to, kind, ended } = value;
      if (to === 0 || (to <= from && ended === undefined)) continue;
      chunks.push({
        _tag: 'chunk',
        runId,
        rowId,
        from,
        to,
        text,
        ...(kind === undefined ? {} : { kind }),
        ...(ended === undefined ? {} : { ended }),
      });
    }
  }
  return chunks;
}
