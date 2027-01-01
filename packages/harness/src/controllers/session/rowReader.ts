/**
 * One connection's reader of selected rows, each decoded by the row codec
 * (`./rowCodec`). A row this build cannot read is skipped, with one warning
 * per kind and reason. Two kinds leave something in their place: a run whose
 * `run.start` is skipped still lists (`bareStart`), and one whose
 * `approval.policy` is skipped asks for everything (`strictestPolicy`). A
 * display read shows a call's rows as its tool card (`callCard`) and a
 * model's response as its text (`responseRow`).
 */
import { zstdDecompressSync } from 'node:zlib';

import { Array as Arr, Effect, Result, Schema, Struct } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';

import {
  NO_APPROVAL_GRANTS,
  STRICTEST_GRANTS,
} from '@shared/approvalBypassKind';
import { withLogChannel } from '@logger/effectLog';
import {
  RunIdSchema,
  SCRIPT_CALL_ID,
  TOOL_CALL_STATUS,
  factName,
  type ToolFact,
  scriptCallOutcome,
  type ScriptCallPayload,
  type ToolResultPayload,
  issuedCalls,
  isDisplayRow,
  type DisplayRow,
  type SessionRow,
  type ToolCard,
} from '@shared/schemas';
import { parseCallArguments } from '@agent/runtime/run/tools';
import { BARE_START } from '@shared/session/runRowReads';
import {
  HistoryUnreadable,
  type RunReads,
  type ScriptCallCard,
} from '@shared/session/database';
import { turnReasoning, turnText } from '@shared/session/runFacts';
import type { FactKinds } from '@tools/plugins';
import { sha256Hex } from '@utils/core/idHash';

import {
  blobText,
  causeOf,
  decodeRow,
  decodeStoredRow,
  readPluginFact,
  decodeEnd,
  decodeConfig,
  READ_BODY,
  READ_SCRIPT_CALLS,
  EVENT_COLUMNS,
  EVENT_FROM,
  EVENT_JOINS,
  EVENT_POSITION,
  readSqlRow,
  type Blobs,
  type SqlRow,
} from './rowCodec';
import { StoreCheckFailed } from '@shared/session/storeDriver';
import type { StoreConnection } from './storeConnection';

/** The maximum number of stored rows decoded at once by a paged read. */
export const PAGE_ROWS = 2000;
/** One aggregate's surrogate, from its run id. */
export const AGGREGATE = '(SELECT id FROM event_sequence WHERE logical_id = ?)';
/** The call rows a display read shows as tool cards ({@link callCard}):
 *  the rows that issue calls and their results. */
export const CARD_ROW_TYPES = Object.freeze([
  'model.message',
  'script.call',
  'tool.result',
] as const satisfies readonly SessionRow['type'][]);
// A wait, a resume or an end changes whether a tool card can be open.
export const CARD_HISTORY_TYPES = Object.freeze([
  ...CARD_ROW_TYPES,
  'run.activate',
  'run.position',
  'run.end',
] as const satisfies readonly SessionRow['type'][]);
/** Both the listing and the inbox read just the open deliveries. */
export const PENDING = `follow_up f INDEXED BY follow_up_pending
  CROSS JOIN event e ON f.consumed IS NULL AND e."commit" = f.queued ${EVENT_JOINS}`;
/** The current rows of the listing projection and their run ids. */
export const LISTED = `listing_entry l
  CROSS JOIN event e ON e."commit" = l."commit" ${EVENT_JOINS}`;

/** The current listing in commit order. A returning reader needs the
 *  most recent consumption for the run's activity time. The pending
 *  deliveries themselves are all in the listing. */
export const READ_LISTING = `SELECT * FROM (
  SELECT ${EVENT_COLUMNS} FROM ${LISTED} WHERE s.closed_by IS NULL
  UNION ALL
  SELECT ${EVENT_COLUMNS} FROM ${PENDING} WHERE s.closed_by IS NULL
  UNION ALL
  SELECT ${EVENT_COLUMNS} FROM ${EVENT_FROM}
  WHERE s.closed_by IS NULL AND e."commit" IN (
    SELECT MAX("commit") FROM event INDEXED BY event_type_commit
    WHERE type = 'followup.consumed' AND "commit" > NULLIF(?, 0)
    GROUP BY aggregate
  )
  UNION ALL
  SELECT ${EVENT_POSITION}, 'usage' AS type, NULL AS version, u.usage AS data
  FROM run_usage u
    JOIN event e ON e."commit" = u."commit"
    JOIN event_sequence s ON s.id = u.aggregate
  WHERE s.closed_by IS NULL
) ORDER BY "commit"`;

/** A run with a recorded start that has not been removed. */
export const OPEN_RUN = `(SELECT id FROM event_sequence
  WHERE logical_id = ? AND closed_by IS NULL
    AND start_commit IS NOT NULL)`;

/** Seek backwards on (aggregate, type, seq). Only an unreadable row
 *  requires a second seek. */
const LAST_OF_TYPE = `SELECT ${EVENT_COLUMNS} FROM event e ${EVENT_JOINS}
  WHERE e.aggregate = ${OPEN_RUN} AND e.type = ? AND e.seq <= ?`;
export const READ_LAST = `${LAST_OF_TYPE} ORDER BY e.seq DESC LIMIT 1`;
/** Skip model-only switches in SQLite. An invalid body still goes through
 *  the row decoder, so it is reported like any other damaged row. */
export const READ_BINDING = `SELECT * FROM (${LAST_OF_TYPE})
  WHERE CASE WHEN json_valid(data) THEN json_type(data, '$.binding') IS NOT NULL ELSE 1 END
  ORDER BY seq DESC LIMIT 1`;

// A background child may finish opening after the parent resumes. Locate
// the call by its card and, for a script's call, its enclosing card.
const READ_LAUNCHING_CALL = `SELECT ${EVENT_COLUMNS} FROM event_sequence s
  CROSS JOIN call_card c ON c.aggregate = s.id AND c.card IN (?, ?)
  CROSS JOIN event e ON e."commit" = c."commit"
  WHERE s.uid = ? AND s.logical_id = ? AND s.closed_by IS NULL
    AND e.aggregate = s.id AND e."commit" < ?
  ORDER BY e.seq`;

export const READ_RUN_RECORD = `SELECT ${EVENT_COLUMNS}
  FROM ${LISTED}
  WHERE l.aggregate = ${OPEN_RUN}
    AND e.type IN (SELECT value FROM json_each(?))
  ORDER BY e."commit"`;
/** The latest lifecycle rows that govern input. */
export const READ_INPUT_STATUS = `WITH target(id) AS (SELECT ${AGGREGATE})
  SELECT ${EVENT_COLUMNS} FROM ${LISTED}
  WHERE l.aggregate = (SELECT id FROM target)
    AND e.type IN ('run.start', 'run.activate', 'run.stop', 'followup.paused', 'run.removed')`;
/** A reader also needs the messages that are still pending. */
export const READ_INBOX = `${READ_INPUT_STATUS}
  UNION ALL
  SELECT ${EVENT_COLUMNS} FROM ${PENDING}
  WHERE f.aggregate = (SELECT id FROM target)
  ORDER BY "commit"`;
/** The blobs of the digests bound as one `json_each` array. */
const READ_BLOBS = `SELECT digest, value FROM blob
  WHERE digest IN (SELECT value FROM json_each(?))`;
/** One stored blob, as `READ_BLOBS` selects it. */
const readBlob = Schema.decodeUnknownSync(
  Schema.Struct({
    digest: Schema.String,
    value: Schema.instanceOf(Uint8Array),
  }),
);
const decodeBlobText = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.String),
);
/** One blob's string, verified against its address. */
function inflateBlob(value: Uint8Array, digest: string): string {
  const text = zstdDecompressSync(value).toString('utf8');
  if (sha256Hex(text) !== digest)
    throw new Error('its text does not hash to its digest');
  return decodeBlobText(text);
}
/** Fetch each link before reading the distinct addresses. A shared
 * string is decoded once, and only its own rows may use it. */
const INLINE_LINKS = `SELECT "commit", digest FROM event_blob
  WHERE inline = 1 AND "commit" IN (SELECT value FROM json_each(?))`;
const readLinks = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ commit: Schema.Int, digest: Schema.String })),
);
const decodeCommit = Schema.decodeUnknownSync(Schema.Int);
const decodeRunId = Schema.decodeUnknownSync(RunIdSchema);
const readStages = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ slot: Schema.Int, stageId: Schema.String })),
);

// A successful call can return a child's envelope as its value.
const envelopeFiles = Schema.decodeUnknownResult(
  Schema.Struct({ files: Schema.Array(Schema.String) }),
);

/** A selected row's reader. */
export interface RowReader {
  /** Unreadable sources found since open, and any broken inline texts
   *  shared with other events. A version or plugin mismatch is separate. */
  readonly damaged: ReadonlyMap<number, readonly string[]>;
  /** A later write supplied bytes missing at open. Older references can
   * only take effect together, when the next session reads from zero. */
  readonly deferRestored: (digest: string) => Effect.Effect<void, SqlError>;
  /** The full contents this connection can read by address. */
  readonly reads: Pick<
    RunReads,
    | 'config'
    | 'result'
    | 'blobs'
    | 'launchingCall'
    | 'scriptCalls'
    | 'pluginFactsAt'
  >;
  /** The events of `rows`, each row this build cannot read skipped (one
   *  warning per kind and reason), an `approval.policy` as the strictest
   *  one. An absent plugin's fact reads unavailable. A run whose
   *  `run.start` was skipped has no start here, so its record reads as none
   *  and nothing resumes it. */
  readonly read: (
    rows: readonly SqlRow[],
  ) => Effect.Effect<readonly SessionRow[], SqlError>;
  /** {@link read} for the listing. A skipped `run.start` reads bare, so
   *  its run still lists. */
  readonly readListed: RowReader['read'];
  /** {@link read} for the rows a run continues from: one this build cannot
   *  read fails it, because the run would go on without what it said. */
  readonly readHistory: (
    rows: readonly SqlRow[],
  ) => Effect.Effect<readonly SessionRow[], SqlError | HistoryUnreadable>;
  /** Rebuild shared indexes from the stored events, including bare starts,
   *  before applying the current process's plugin readers. */
  readonly readForProjection: RowReader['read'];
  /** Add the launching stage to each child in a new or decoded batch. */
  readonly withStages: (
    events: SessionRow[],
  ) => Effect.Effect<SessionRow[], SqlError>;
}

/** The reader of a store's rows, over the process's plugin `factKinds`. */
export function rowReader(
  {
    exec,
    path,
    query,
    afterCommit,
  }: Pick<StoreConnection, 'exec' | 'path' | 'query' | 'afterCommit'>,
  factKinds: FactKinds,
): RowReader {
  const deferred = new Set<number>();
  const damaged = new Map<number, readonly string[]>();
  const warned = new Set<string>();
  const warnOnce = (key: string, message: string) =>
    Effect.suspend(() => {
      if (warned.has(key)) return Effect.void;
      warned.add(key);
      return Effect.logWarning(message).pipe(withLogChannel('sessionDatabase'));
    });
  const warnSkipped = (type: string, reason: string) =>
    warnOnce(
      `${type}: ${reason}`,
      `${path}: skipped ${type} rows this build cannot read (${reason}). ${
        type === 'approval.policy'
          ? 'Their runs ask for every approval until one is granted again.'
          : 'Their runs are still listed, without what those rows recorded; a conversation that needs one of them cannot be resumed or forked.'
      }`,
    );
  const empty: Blobs = new Map();
  const inflated = (keys: readonly string[]) =>
    keys.length === 0
      ? Effect.succeed(empty)
      : Effect.map(exec(READ_BLOBS, [JSON.stringify(keys)]), (rows): Blobs => {
          // A damaged blob is kept with why it does not read: the row naming
          // it reads as damaged, a strict read of it fails, each saying why.
          const texts = new Map<string, Result.Result<string, string>>();
          for (const row of rows) {
            const { digest, value } = readBlob(row);
            texts.set(
              digest,
              Result.try({
                try: () => inflateBlob(value, digest),
                catch: (error) =>
                  `Blob ${digest} is unreadable: ${causeOf(error)}`,
              }),
            );
          }
          return texts;
        });
  /** A blob a row names that the store no longer holds readable fails the
   *  read, typed, saying why. */
  const blobs = (digests: readonly string[]) =>
    Effect.flatMap(inflated(digests), (texts) => {
      const unread = digests.flatMap((digest) => {
        const text = blobText(texts, digest);
        return Result.isFailure(text) ? [text.failure] : [];
      });
      if (unread.length > 0)
        return Effect.fail(
          new StoreCheckFailed({ message: `${path}: ${unread.join('; ')}` }),
        );
      return Effect.succeed((digest: string) => {
        const text = texts.get(digest);
        if (text === undefined || Result.isFailure(text))
          throw new Error(`The blob ${digest} was not part of this read`);
        return text.success;
      });
    });
  const inlineTexts = Effect.fnUntraced(function* (rows: readonly SqlRow[]) {
    // Only the codec writes a literal "$b" key. User keys have an
    // extra "$", and a quote inside a string is escaped.
    const sources = new Map<number, Set<string>>();
    for (const { data, commit } of rows) {
      if (typeof data !== 'string' || !data.includes('"$b":')) continue;
      const digests = new Set<string>();
      for (const reference of data.matchAll(/"\$b":"([^"]+)"/g))
        digests.add(Arr.getUnsafe(reference, 1));
      sources.set(decodeCommit(commit), digests);
    }
    if (!sources.size) return () => empty;
    // A projected body can retain one linked text and omit many others.
    // Each digest must belong to this event and occur in the selected data.
    const links = readLinks(
      yield* exec(INLINE_LINKS, [JSON.stringify([...sources.keys()])]),
    ).filter(({ commit, digest }) => sources.get(commit)?.has(digest));
    const texts = yield* inflated([
      ...new Set(links.map((link) => link.digest)),
    ]);
    const linked = Map.groupBy(links, ({ commit }) => commit);
    return (at: number): Blobs => {
      const row = linked.get(at);
      return row
        ? new Map(row.map(({ digest }) => [digest, blobText(texts, digest)]))
        : empty;
    };
  });
  // The same lookup serves a cold listing and a batch of new children.
  // Match by parent incarnation and card. A provider can reuse a call id.
  const withStages = Effect.fnUntraced(function* (events: SessionRow[]) {
    const calls: [number, string, string][] = [];
    for (const [index, event] of events.entries())
      if (event.type === 'run.start' && event.parent?.call)
        calls.push([index, event.parent.uid, event.parent.call.card]);
    if (!calls.length) return events;
    const stages = yield* exec(
      `SELECT j.value ->> 0 AS slot, c.stage AS stageId FROM json_each(?) j
       CROSS JOIN event_sequence s ON s.uid = j.value ->> 1
       CROSS JOIN call_card c ON c.aggregate = s.id AND c.card = j.value ->> 2
       WHERE c.stage IS NOT NULL`,
      [JSON.stringify(calls)],
    );
    for (const { slot, stageId } of readStages(stages)) {
      const event = events[slot];
      if (event?.type === 'run.start') events[slot] = { ...event, stageId };
    }
    return events;
  });
  const decodeAll = Effect.fnUntraced(function* (
    rows: readonly SqlRow[],
    target: 'record' | 'listing' | 'projection',
  ) {
    const texts = yield* inlineTexts(rows);
    const events: SessionRow[] = [];
    const skipped: string[] = [];
    for (const raw of rows) {
      const row = readSqlRow(raw);
      const decoded: ReturnType<typeof decodeStoredRow> = deferred.has(
        row.commit,
      )
        ? Result.fail({
            type: row.type,
            reason: 'previously missing text requires reopening the project',
            damaged: true,
          })
        : target === 'projection'
          ? decodeStoredRow(row, texts(row.commit))
          : decodeRow(row, factKinds, texts(row.commit));
      if (Result.isSuccess(decoded)) {
        events.push(decoded.success);
        continue;
      }
      const { type, reason } = decoded.failure;
      if (
        target !== 'projection' &&
        decoded.failure.damaged &&
        !damaged.has(row.commit)
      ) {
        const digests: string[] = [];
        for (const [digest, text] of texts(row.commit))
          if (Result.isFailure(text)) digests.push(digest);
        damaged.set(row.commit, digests);
      }
      yield* warnSkipped(type, reason);
      skipped.push(`${type} (${reason})`);
      const inPlace =
        strictestPolicy(row) ?? (target === 'record' ? null : bareStart(row));
      if (inPlace !== null) events.push(inPlace);
    }
    return {
      events: target === 'projection' ? events : yield* withStages(events),
      skipped,
    };
  });
  const decode = (...read: Parameters<typeof decodeAll>) =>
    Effect.map(decodeAll(...read), ({ events }) => events);
  const body = <T>(
    row: Extract<SessionRow, { type: 'run.end' | 'run.config' }>,
    read: (data: unknown, blobs: Blobs) => T,
  ) =>
    Effect.gen(function* () {
      const { aggregateId, seq, commit, type } = row;
      if (deferred.has(commit))
        return yield* new StoreCheckFailed({
          message: `${path}: reopen the project to read the restored ${type} for ${aggregateId} at ${commit}`,
        });
      const rows = yield* exec(READ_BODY, [commit, seq, type, aggregateId]);
      const [stored] = rows;
      if (!stored) return null;
      const texts = yield* inlineTexts(rows);
      return yield* Effect.try({
        try: () => read(stored.data, texts(commit)),
        catch: (reason) =>
          new StoreCheckFailed({
            message: `${path}: unreadable ${type} for ${aggregateId} at ${commit}: ${causeOf(reason)}`,
          }),
      });
    });
  return {
    damaged,
    deferRestored: Effect.fnUntraced(function* (digest) {
      // The writer has not linked the new row yet. Only the earlier
      // unreadable rows must stay out of this session's prefix.
      const refs = yield* exec(
        'SELECT "commit" FROM event_blob WHERE digest = ? AND inline = 1',
        [digest],
      );
      const commits = refs.map((row) => decodeCommit(row.commit));
      // These rows already lacked text before the write. Keep them out
      // of reads inside the transaction, even if it later rolls back.
      for (const commit of commits) deferred.add(commit);
      yield* afterCommit(
        Effect.suspend(() => {
          // A write can be the first evidence of missing text. Even a
          // page that skips these rows must use the corrected count.
          for (const commit of commits)
            if (!damaged.has(commit)) damaged.set(commit, []);
          return warnOnce(
            'restored',
            `${path}: missing text restored. Reopen the project to include previously skipped rows.`,
          );
        }),
      );
    }),
    reads: {
      pluginFactsAt: Effect.fnUntraced(function* (id, through) {
        // The listing only knows today's values. At an earlier cut the
        // newest structurally valid row still wins, even if its plugin
        // cannot read it. Never fall back to a superseded value.
        const remaining = new Set(Object.keys(factKinds));
        const facts: ToolFact[] = [];
        while (remaining.size > 0) {
          const page = yield* exec(
            `${LAST_OF_TYPE} ORDER BY e.seq DESC LIMIT ${PAGE_ROWS}`,
            [id, 'plugin.fact', through],
          );
          for (const row of yield* decode(page, 'projection')) {
            if (row.type !== 'plugin.fact' || !remaining.delete(factName(row)))
              continue;
            const read = readPluginFact(row, factKinds);
            if (Result.isFailure(read))
              yield* warnSkipped(read.failure.type, read.failure.reason);
            else
              facts.push(
                Struct.pick(row, ['plugin', 'kind', 'version', 'value']),
              );
          }
          if (page.length < PAGE_ROWS) break;
          through = readSqlRow(page[PAGE_ROWS - 1]).seq - 1;
        }
        return facts.reverse();
      }, query),
      scriptCalls: Effect.fnUntraced(function* (id) {
        const rows = yield* exec(READ_SCRIPT_CALLS, [SCRIPT_CALL_ID, id]);
        const visible: ScriptCallPayload[] = [];
        const latest = new Map<string, ToolResultPayload>();
        for (const row of yield* decode(rows, 'record')) {
          if (row.type === 'tool.result')
            latest.set(row.payload.callId, row.payload);
          // The script's own catalog functions open no card.
          if (row.type === 'script.call' && row.payload.logId !== null)
            visible.push(row.payload);
        }
        const files = new Set<string>();
        const calls = visible.map(
          ({ seq, toolName, section, callId }): ScriptCallCard => {
            const answer = latest.get(callId);
            if (
              answer?.result.status === 'executed' &&
              answer.result.value !== undefined
            ) {
              const envelope = envelopeFiles(answer.result.value);
              if (Result.isSuccess(envelope))
                for (const path of envelope.success.files) files.add(path);
            }
            return { seq, toolName, section, ...scriptCallOutcome(answer) };
          },
        );
        return {
          script: latest.get(SCRIPT_CALL_ID)?.result,
          calls,
          files: [...files],
        };
      }, query),
      launchingCall: Effect.fnUntraced(function* ({ parent, commit, stageId }) {
        if (!parent?.call) return null;
        const { card, callId } = parent.call;
        const rows = yield* exec(READ_LAUNCHING_CALL, [
          card,
          stageId ?? null,
          parent.uid,
          parent.id,
          commit,
        ]);
        const [response, nested] = yield* decode(rows, 'record');
        if (
          response?.type !== 'model.message' ||
          response.payload.kind !== 'response' ||
          (nested && nested.type !== 'script.call')
        )
          return null;
        const issuer = issuedCalls(response.payload).find(
          ({ logId }) => logId === (nested?.stageId ?? card),
        );
        if (
          !issuer ||
          (nested && nested.payload.scriptCallId !== issuer.callId)
        )
          return null;
        const call = nested?.payload ?? issuer;
        return call.logId === card && call.callId === callId
          ? { toolName: call.toolName, seq: response.seq }
          : null;
      }, query),
      result: (row) => query(body(row, decodeEnd)),
      config: (row) => query(body(row, decodeConfig)),
      blobs: (digests) => query(blobs(digests)),
    },
    withStages,
    read: (rows) => decode(rows, 'record'),
    readListed: (rows) => decode(rows, 'listing'),
    readForProjection: (rows) => decode(rows, 'projection'),
    readHistory: (rows) =>
      Effect.flatMap(decodeAll(rows, 'record'), ({ events, skipped }) =>
        skipped.length === 0
          ? Effect.succeed(events)
          : new HistoryUnreadable({
              message: `${path}: this build cannot read ${[...new Set(skipped)].join(', ')}`,
            }),
      ),
  };
}

/** A `run.start` this build cannot read as a bare one, so its run still
 *  lists. Never read as a run's record: its identity, parent, grants and
 *  budget are unknown. */
function bareStart(
  row: ReturnType<typeof readSqlRow>,
): (SessionRow & { [BARE_START]: true }) | null {
  if (row.type !== 'run.start' || !row.uid) return null;
  return {
    type: 'run.start',
    [BARE_START]: true,
    uid: row.uid,
    maxCostUsd: null,
    aggregateId: decodeRunId(row.logicalId),
    seq: row.seq,
    commit: row.commit,
    at: row.at,
    identity: { kind: 'agent', agent: 'unknown' },
    takesFollowUps: false,
    parent: null,
    provenance: null,
    grants: NO_APPROVAL_GRANTS,
  };
}

/** An `approval.policy` this build cannot read as one that grants nothing.
 *  Without it the grants it replaced would stand again, the ones a person
 *  took back included. */
function strictestPolicy(
  row: ReturnType<typeof readSqlRow>,
): Extract<SessionRow, { type: 'approval.policy' }> | null {
  if (row.type !== 'approval.policy') return null;
  return {
    type: 'approval.policy',
    aggregateId: decodeRunId(row.logicalId),
    seq: row.seq,
    commit: row.commit,
    at: row.at,
    snapshot: STRICTEST_GRANTS,
  };
}

/**
 * A display reader needs the arguments and any card the tool states for
 * them. An indexer needs only the id and name. Reading the input lazily
 * also lets a page select one of several calls in a single response.
 */
export type CardInput = (
  logId: string,
  toolName: string,
  read: () => unknown,
) => { readonly input: Schema.Json; readonly card?: ToolCard } | undefined;

/** The display events behind one stored row, before usage is added. */
export function displayParts(row: SessionRow, input: CardInput): DisplayRow[] {
  if (isDisplayRow(row)) return [row];
  return [...responseRow(row), ...callCard(row, input)];
}

/** The calls a row issues, each as its card opens: a response's local
 *  calls with their dispatch facts (the schema binds them one to one, in
 *  order), a script run's handed-down call, or a script's call. */
function cardCalls(row: SessionRow): readonly {
  readonly logId: string | null;
  readonly toolName: string;
  readonly read: () => unknown;
  readonly section: string | null;
}[] {
  if (row.type === 'script.call')
    return [{ ...row.payload, read: () => row.payload.input }];
  if (row.type !== 'model.message') return [];
  const p = row.payload;
  if (p.kind !== 'response' && p.kind !== 'handed-down') return [];
  return issuedCalls(p).map(({ logId, toolName, argumentsText }) => ({
    logId,
    toolName,
    read: () => parseCallArguments(argumentsText),
    section: null,
  }));
}

/**
 * The tool card rows a call row shows, on that row's envelope: the row that
 * issues a call (a `response`, a script run's `handed-down` call, a
 * `script.call`) opens its card (`tool.start`), with the input the model or
 * the script gave it and the card its tool states; a `tool.result` that
 * names a card closes it (`tool.end`) with the call's stored result. A
 * display read returns them in the call row's place, so a card is never
 * stored beside the calls it shows.
 */
function callCard(row: SessionRow, input: CardInput): readonly DisplayRow[] {
  const { aggregateId, seq, commit, at } = row;
  const stageId =
    row.type === 'script.call' || row.type === 'tool.result'
      ? row.stageId
      : undefined;
  const envelope = {
    aggregateId,
    seq,
    commit,
    at,
    ...(stageId === undefined ? {} : { stageId }),
  };
  if (row.type === 'tool.result') {
    const { logId, result, skipped } = row.payload;
    if (logId === null) return [];
    return [
      {
        ...envelope,
        type: 'tool.end',
        logId,
        status:
          result.status === 'error'
            ? TOOL_CALL_STATUS.FAILED
            : TOOL_CALL_STATUS.COMPLETED,
        result,
        ...(result.status === 'executed' &&
        result.reusedFrom === undefined &&
        result.edits?.length
          ? { edits: result.edits }
          : {}),
        ...(skipped === true ? { skipped } : {}),
      },
    ];
  }
  return cardCalls(row).flatMap(({ logId, toolName, read, section }) => {
    if (logId === null) return [];
    const shown = input(logId, toolName, read);
    if (!shown) return [];
    return [
      {
        ...envelope,
        type: 'tool.start',
        logId,
        toolName,
        ...shown,
        ...(section === null ? {} : { section }),
      },
    ];
  });
}

/**
 * The `response` row a model's committed response shows, on that row's
 * envelope, or none: its reasoning and its text, and the limit that ended it
 * early. A display read returns it in the response row's place, so a
 * model's text is stored once, in its response, and a response with neither
 * shows nothing.
 */
function responseRow(row: SessionRow): readonly DisplayRow[] {
  if (row.type !== 'model.message' || row.payload.kind !== 'response')
    return [];
  const { aggregateId, seq, commit, at } = row;
  const { responseId, turn } = row.payload;
  const reasoning = turnReasoning(turn);
  const text = turnText(turn);
  if (reasoning === '' && text === '') return [];
  const { finishReason } = turn;
  return [
    {
      type: 'response',
      aggregateId,
      seq,
      commit,
      at,
      responseId,
      ...(reasoning === '' ? {} : { reasoning }),
      ...(text === '' ? {} : { text }),
      ...((finishReason === 'length' || finishReason === 'content-filter') && {
        cut: finishReason,
      }),
    },
  ];
}
