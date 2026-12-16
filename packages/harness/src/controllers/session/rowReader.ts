/**
 * One connection's reader of selected rows, each decoded by the row codec
 * (`./rowCodec`). A row this build cannot read is skipped, with one warning
 * per kind and reason, and never refuses its run: a run reads and resumes
 * from the rows it can read. A display read shows a call's rows as its tool
 * card (`callCard`) and a model's response as its text (`responseRow`).
 */
import { zstdDecompressSync } from 'node:zlib';

import { Array as Arr, Effect, Result, Schema } from 'effect';
import type { SqlError } from 'effect/sql/SqlError';

import { NO_APPROVAL_GRANTS } from '@shared/approvalBypassKind';
import { withLogChannel } from '@logger/effectLog';
import {
  RunIdSchema,
  SCRIPT_CALL_ID,
  TOOL_CALL_STATUS,
  readsSkipped,
  type ScriptCallPayload,
  type ToolResultPayload,
  responseCalls,
  toJsonValue,
  type DisplayRow,
  type SessionRow,
  type ToolCard,
} from '@shared/schemas';
import { parseCallArguments } from '@agent/runtime/run/tools';
import { BARE_START } from '@shared/session/runRowReads';
import type { RunReads, ScriptCallCard } from '@shared/session/database';
import { turnReasoning, turnText } from '@shared/session/runFacts';
import type { FactKinds } from '@tools/plugins';
import { sha256Hex } from '@utils/core/idHash';

import {
  blobText,
  causeOf,
  decodeRow,
  decodeEnd,
  decodeConfig,
  READ_BODY,
  READ_SCRIPT_CALLS,
  aggregateColumns,
  EVENT_COLUMNS,
  EVENT_FROM,
  EVENT_JOINS,
  EVENT_POSITION,
  readSqlRow,
  type Blobs,
  type SqlRow,
} from './rowCodec';
import { StoreCheckFailed } from './storeAside';
import type { StoreConnection } from './storeConnection';

/** One aggregate's surrogate, from its two columns. */
export const AGGREGATE =
  '(SELECT id FROM event_sequence WHERE kind = ? AND logical_id = ?)';
/** The call rows a display read shows as tool cards ({@link callCard}):
 *  the rows that issue calls and their results. */
export const CARD_ROW_TYPES = Object.freeze([
  'model.message',
  'script.call',
  'tool.result',
] as const satisfies readonly SessionRow['type'][]);
/** Both the listing and the inbox read just the open deliveries. */
const PENDING = `follow_up f INDEXED BY follow_up_pending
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

const OPEN_RUN = `(SELECT id FROM event_sequence
  WHERE kind = ? AND logical_id = ? AND closed_by IS NULL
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

/** A committed assistant message comes from a model response or an
 *  external agent's text log. Walk the run's sequence backwards, skipping
 *  private messages and calls without an answer. Pass invalid JSON or a part of
 *  unknown shape to the row decoder. */
export const READ_REPLY = `SELECT ${EVENT_COLUMNS} FROM event e ${EVENT_JOINS}
  WHERE e.aggregate = ${OPEN_RUN} AND CASE e.type
    WHEN 'model.message' THEN CASE
      WHEN e."commit" NOT IN (SELECT "commit" FROM model_activity) THEN 0
      WHEN NOT json_valid(e.data) THEN 1
      WHEN json_type(e.data, '$.payload.turn.content') IS NOT 'array' THEN 1
      ELSE EXISTS (
        SELECT 1 FROM json_each(e.data, '$.payload.turn.content') part
        WHERE CASE WHEN part.type = 'object'
          THEN coalesce(part.value ->> '$.kind', '') NOT IN ('local-call', 'reasoning') ELSE 1 END
      ) END
    WHEN 'log' THEN CASE WHEN json_valid(e.data)
      THEN e.data ->> '$.messageType' = ?
      ELSE 1 END
    ELSE 0 END
    AND e.seq <= ? ORDER BY e.seq DESC LIMIT 1`;

// A background child may finish opening after the parent resumes. Locate
// the call by its card and, for a script's call, its enclosing card.
const READ_LAUNCHING_CALL = `SELECT ${EVENT_COLUMNS} FROM event_sequence s
  CROSS JOIN call_card c ON c.aggregate = s.id AND c.card IN (?, ?)
  CROSS JOIN event e ON e."commit" = c."commit"
  WHERE s.uid = ? AND s.logical_id = ? AND s.closed_by IS NULL
    AND e.aggregate = s.id AND e."commit" < ?
  ORDER BY e.seq`;

/** The rows one open run's record is read from, in commit order: the newest
 *  row of each record kind bound as a `json_each` array (each plugin fact,
 *  each title's author), as the listing indexes them. None for a run never
 *  started or closed by its deletion marker. */
export const READ_RUN_RECORD = `SELECT ${EVENT_COLUMNS}
  FROM ${LISTED}
  WHERE l.aggregate = ${OPEN_RUN}
    AND e.type IN (SELECT value FROM json_each(?))
  ORDER BY e."commit"`;
/** The latest lifecycle rows that govern input. */
export const READ_INPUT_STATUS = `WITH target(id) AS (SELECT ${AGGREGATE})
  SELECT ${EVENT_COLUMNS} FROM ${LISTED}
  WHERE l.aggregate = (SELECT id FROM target)
    AND e.type IN ('run.activate', 'run.stop', 'run.end', 'run.removed')`;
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
const BlobRowSchema = Schema.Struct({
  digest: Schema.String,
  value: Schema.instanceOf(Uint8Array),
});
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
/** The blobs a batch of rows inflates, by the rows' commits: the strings
 *  the codec moved out of them (`event_blob.inline`). A media address is
 *  linked too, but its bytes are never fetched. Deduplicate addresses
 *  first, so SQLite never indexes the compressed values to compare them. */
const INLINE_BLOBS = `SELECT digest, value FROM blob WHERE digest IN (
  SELECT digest FROM event_blob
  WHERE inline = 1 AND "commit" IN (SELECT value FROM json_each(?))
)`;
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
  /** The full contents this connection can read by address. */
  readonly reads: Pick<
    RunReads,
    'config' | 'result' | 'blobs' | 'launchingCall' | 'scriptCalls'
  >;
  /** The events of `rows`, each row this build cannot read skipped (one
   *  warning per kind and reason). An absent plugin's fact reads
   *  unavailable. A run whose `run.start` was skipped has no start here, so
   *  its record reads as none and nothing resumes it. */
  readonly read: (
    rows: readonly SqlRow[],
  ) => Effect.Effect<readonly SessionRow[], SqlError>;
  /** {@link read} for the listing and its projection: a skipped `run.start`
   *  reads bare, so its run still lists. */
  readonly readListed: RowReader['read'];
  /** Add the launching stage to each child in a new or decoded batch. */
  readonly withStages: (
    events: SessionRow[],
  ) => Effect.Effect<SessionRow[], SqlError>;
}

/** The reader of a store's rows, over the process's plugin `factKinds`. */
export function rowReader(
  { exec, path, query }: Pick<StoreConnection, 'exec' | 'path' | 'query'>,
  factKinds: FactKinds,
): RowReader {
  const warned = new Set<string>();
  const warnOnce = (key: string, message: string) =>
    Effect.suspend(() => {
      if (warned.has(key)) return Effect.void;
      warned.add(key);
      return Effect.logWarning(message).pipe(withLogChannel('sessionDatabase'));
    });
  /** The blobs `statement` selects by the keys it is given, inflated. */
  const inflated = (statement: string, keys: readonly unknown[]) =>
    keys.length === 0
      ? Effect.succeed<Blobs>(new Map())
      : Effect.map(exec(statement, [JSON.stringify(keys)]), (rows): Blobs => {
          // A damaged blob is kept with why it does not read: the row naming
          // it reads as damaged, a strict read of it fails, each saying why.
          const texts = new Map<string, Result.Result<string, string>>();
          for (const row of rows) {
            const { digest, value } =
              Schema.decodeUnknownSync(BlobRowSchema)(row);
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
    Effect.flatMap(inflated(READ_BLOBS, digests), (texts) => {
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
  const inlineTexts = (rows: readonly SqlRow[]) => {
    // Only the codec writes a literal "$b" key. User keys have an
    // extra "$", and a quote inside a string is escaped.
    const commits: number[] = [];
    for (const { data, commit } of rows)
      if (typeof data === 'string' && data.includes('"$b":'))
        commits.push(decodeCommit(commit));
    return inflated(INLINE_BLOBS, commits);
  };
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
      if (event.type === 'run.start') events[slot] = { ...event, stageId };
    }
    return events;
  });
  const decode = Effect.fnUntraced(function* (
    rows: readonly SqlRow[],
    listed: boolean,
  ) {
    const texts = yield* inlineTexts(rows);
    const events: SessionRow[] = [];
    for (const row of rows) {
      const decoded = decodeRow(row, factKinds, texts);
      if (Result.isSuccess(decoded)) {
        events.push(decoded.success);
        continue;
      }
      const { type, reason } = decoded.failure;
      yield* warnOnce(
        `${type}: ${reason}`,
        `${path}: skipped ${type} rows this build cannot read (${reason}); their runs read and resume from the rest.`,
      );
      const start = listed ? bareStart(readSqlRow(row)) : null;
      if (start !== null) events.push(start);
    }
    return yield* withStages(events);
  });
  const body = <T>(
    row: Extract<SessionRow, { type: 'run.end' | 'run.config' }>,
    read: (data: unknown, blobs: Blobs) => T,
  ) =>
    Effect.gen(function* () {
      const { aggregateId, seq, commit, type } = row;
      const rows = yield* exec(READ_BODY, [commit, seq, type, aggregateId]);
      if (!rows.length) return null;
      const texts = yield* inlineTexts(rows);
      return yield* Effect.try({
        try: () => read(rows[0].data, texts),
        catch: (reason) =>
          new StoreCheckFailed({
            message: `${path}: unreadable ${type} for ${aggregateId} at ${commit}: ${causeOf(reason)}`,
          }),
      });
    });
  return {
    reads: {
      scriptCalls: Effect.fnUntraced(function* (id) {
        const rows = yield* exec(READ_SCRIPT_CALLS, [
          SCRIPT_CALL_ID,
          ...aggregateColumns(id),
        ]);
        const visible: ScriptCallPayload[] = [];
        const latest = new Map<string, ToolResultPayload>();
        for (const row of yield* decode(rows, false)) {
          if (row.type === 'tool.result')
            latest.set(row.payload.callId, row.payload);
          // The script's own catalog functions open no card.
          if (row.type === 'script.call' && row.payload.logId !== null)
            visible.push(row.payload);
        }
        const files = new Set<string>();
        const calls = visible.map(
          ({ seq, toolName, section, callId }): ScriptCallCard => {
            const card = { seq, toolName, section };
            const answer = latest.get(callId);
            if (!answer) return { ...card, status: 'unfinished' };
            const { result, skipped } = answer;
            if (result.status === 'error')
              return {
                ...card,
                status: readsSkipped(skipped === true, result)
                  ? 'skipped'
                  : 'failed',
                error: result.error,
              };
            if (result.value !== undefined) {
              const envelope = envelopeFiles(result.value);
              if (Result.isSuccess(envelope))
                for (const path of envelope.success.files) files.add(path);
            }
            return {
              ...card,
              status: 'completed',
              reusedFrom: result.reusedFrom,
            };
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
        const [response, nested] = yield* decode(rows, false);
        if (
          response?.type !== 'model.message' ||
          response.payload.kind !== 'response' ||
          (nested && nested.type !== 'script.call')
        )
          return null;
        const issuer = responseCalls(response.payload).find(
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
    read: (rows) => decode(rows, false),
    readListed: (rows) => decode(rows, true),
  };
}

/** A `run.start` this build cannot read as a bare one, so its run still
 *  lists. Never read as a run's record: its identity, parent, grants and
 *  budget are unknown. */
function bareStart(
  row: ReturnType<typeof readSqlRow>,
): (SessionRow & { [BARE_START]: true }) | null {
  if (row.type !== 'run.start' || row.kind !== 'run') return null;
  return {
    type: 'run.start',
    [BARE_START]: true,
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

/** The card a tool states for a call's input (`ToolDefinition.card`), as
 *  the table this process loaded reads it; none for a tool that states
 *  none, one the table lacks, or an input its schema refuses. */
export type StatedCard = (
  toolName: string,
  input: unknown,
) => ToolCard | undefined;

/** The calls a row issues, each as its card opens: a response's local
 *  calls with their dispatch facts (the schema binds them one to one, in
 *  order), a script run's handed-down call, or a script's call. */
function issuedCalls(row: SessionRow): readonly {
  readonly logId: string | null;
  readonly toolName: string;
  readonly input: unknown;
  readonly section?: string | null;
}[] {
  if (row.type === 'script.call') return [row.payload];
  if (row.type !== 'model.message') return [];
  const p = row.payload;
  if (p.kind === 'handed-down')
    return [{ ...p.call, input: parseCallArguments(p.argumentsText) }];
  if (p.kind !== 'response') return [];
  return Arr.zipWith(
    responseCalls(p),
    p.turn.content.filter((part) => part.kind === 'local-call'),
    (fact, { argumentsText }) => ({
      ...fact,
      input: parseCallArguments(argumentsText),
    }),
  );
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
export function callCard(
  row: SessionRow,
  statedCard: StatedCard,
): readonly DisplayRow[] {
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
        ...(skipped === true ? { skipped } : {}),
      },
    ];
  }
  return issuedCalls(row).flatMap(({ logId, toolName, input, section }) => {
    if (logId === null) return [];
    const card = statedCard(toolName, input);
    return [
      {
        ...envelope,
        type: 'tool.start',
        logId,
        toolName,
        input: toJsonValue(input),
        ...(section == null ? {} : { section }),
        ...(card === undefined ? {} : { card }),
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
export function responseRow(row: SessionRow): readonly DisplayRow[] {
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
