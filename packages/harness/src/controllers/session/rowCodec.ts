/**
 * The row codec: the one module that knows a stored shape. It turns a validated draft
 * into the column tuple `Database` inserts, and a selected column tuple back
 * into a typed event or a typed rejection, so nothing above it sees a `version`, a
 * `data` text, an integer aggregate id or the `blob` table, and nothing
 * below it reads a payload field.
 *
 * - **Versions.** A row is written and read at its kind's version
 *   (`ROW_KINDS`). A row this build cannot read (a kind it lacks, another
 *   version, a shape that does not decode) is skipped, and says why: no row
 *   refuses its run or the store.
 * - **Blobs.** A payload string of 4096+ characters is stored once per store,
 *   zstd of its JSON encoding (lone surrogates survive) under that text's
 *   sha256; the row keeps `{"$b": digest}` (a payload's own `$b` key is
 *   stored `$$b`), and the read inflates it, digest verified, from the
 *   batch's blobs the reader fetched (`rowReader.ts`). A `context.blob`
 *   row's value is stored as its canonical JSON text.
 * - **Media.** A media part and a tool attachment name their bytes by the
 *   same address; the draft brings the bytes beside the row (`WithBlobs`),
 *   stored under their address or linked when the store holds them. No
 *   read inflates them: the invocation resolves them before the call.
 * - **Aggregates.** A row's aggregate is its run: stored as two columns,
 *   `kind` (`run`) and `logical_id` (the run id). A row under another kind
 *   (a plugin's own aggregate, which an earlier build wrote) is skipped.
 */
import { constants, zstdCompressSync } from 'node:zlib';
import stableStringify from 'safe-stable-stringify';
import { Predicate, Result, Schema, Struct } from 'effect';
import { truncateSummary } from '@utils/text/stringUtils';
import {
  ROW_KINDS,
  isAgentRunRecord,
  programOf,
  RunRecordFieldsSchema,
  LISTED_AGENT_FIELDS,
  type ListedConfigSchema,
  type RunRecord,
  RunEndRowSchema,
  SessionRowDraftSchema,
  SessionRowSchema,
  StoredTurnSchema,
  Sha256Schema,
  unavailableFactReason,
  type RunId,
  type SessionRow,
  type SessionRowDraft,
  factName,
  PositiveIntSchema,
} from '@shared/schemas';
import type { DraftBlob, WithBlobs } from '@shared/session/historyTurns';
import { turnText } from '@shared/session/runFacts';
import type { FactKinds } from '@tools/plugins';
import { TextBlob } from '@common/storage/textBlob';
import { sha256Hex } from '@utils/core/idHash';

/** One selected store row, its columns by name, decoded where it is read. */
export type SqlRow = Readonly<Record<string, unknown>>;

// zstd: Node 22.15+ (the packages need 22.22.2; Electron and VS Code ship 24).
if (typeof zstdCompressSync !== 'function')
  throw new Error('The session store needs zstd: Node 22.22.2 or later.');

/** A payload key shaped `$b`, `$$b`, …: stored with one more `$`. */
const REF_SHAPED = /^\$+b$/;
const ZSTD_LEVEL_3 = { params: { [constants.ZSTD_c_compressionLevel]: 3 } };
/** An object with its keys of the reference's shape renamed, or itself. */
const renameRefShaped = (value: object, rename: (key: string) => string) =>
  Object.keys(value).some((key) => REF_SHAPED.test(key))
    ? Object.fromEntries(
        Object.entries(value).map(([key, field]) => [
          REF_SHAPED.test(key) ? rename(key) : key,
          field,
        ]),
      )
    : value;

/** The event's position and time, shared with each projection it produces. */
export const EVENT_POSITION = `e."commit" AS "commit", s.kind AS kind,
  s.logical_id AS logicalId, e.seq AS seq, e.at AS at,
  CASE WHEN e.type = 'run.start' THEN s.uid END AS uid`;
/** These two rows have a compact display body at the same commit. The
 * original body stays in the event for setup, execution and result reads. */
const EVENT_DATA = `CASE WHEN e.type IN ('run.config','run.end')
  THEN (SELECT data FROM run_display WHERE "commit" = e."commit")
  ELSE e.data END`;
export const EVENT_COLUMNS = `${EVENT_POSITION}, e.type, e.version, ${EVENT_DATA} AS data`;

// Only the messages in a response contribute to its displayed answer.
// Keep their JSON strings intact, including escaped surrogates and links
// to long text. A full export still reads the reasoning and arguments.
const PROJECT_REPLY = `CASE WHEN e.type = 'model.message'
  AND e.version = ${ROW_KINDS['model.message'].version} AND json_valid(e.data)
  THEN e.data ->> '$.payload.kind' = 'response'
    AND json_type(e.data, '$.payload.turn.content') = 'array' END`;
export const ANSWER_COLUMNS = `${EVENT_POSITION}, e.type,
  iif(${PROJECT_REPLY}, NULL, e.version) AS version,
  CASE WHEN ${PROJECT_REPLY} THEN json_object(
    'responseId', e.data -> '$.payload.responseId',
    'content', json((SELECT json_group_array(json_object(
      'kind', 'message', 'content', part.value -> '$.content') ORDER BY part.key)
      FROM json_each(e.data, '$.payload.turn.content') part
      WHERE part.type = 'object' AND part.value ->> '$.kind' = 'message')))
  ELSE ${EVENT_DATA} END AS data`;

/** A private message or context edit without a call or charge has
 *  nothing to show. Skip it before reading its data or its blobs. */
export const MODEL_ACTIVITY = `(e.type NOT IN ('model.message', 'context.edit')
  OR e."commit" IN (SELECT "commit" FROM model_activity))`;

/** The display reads only a compaction's charge. Like a listing total,
 * the charge has no row version and needs none of its source's blobs.
 * An incompatible source row still goes through the version check. */
const PROJECTED_EDIT = `e.type = 'context.edit' AND e.version = ${ROW_KINDS['context.edit'].version}`;
export const DISPLAY_COLUMNS = `${EVENT_POSITION},
  iif(${PROJECTED_EDIT}, 'usage', e.type) AS type,
  iif(${PROJECTED_EDIT}, NULL, e.version) AS version,
  iif(${PROJECTED_EDIT}, (SELECT usage FROM model_activity WHERE "commit" = e."commit"), ${EVENT_DATA}) AS data`;
/** An event `e`'s aggregate key, joined on. */
export const EVENT_JOINS = `JOIN event_sequence s ON s.id = e.aggregate`;
/** An event with its aggregate's key. */
export const EVENT_FROM = `event e ${EVENT_JOINS}`;

/** A script summary needs the script's own answer, but from its nested
 *  calls only status, errors, reuse and any returned file names. Discard
 *  the other text references before deciding which blobs to inflate.
 *  Only project a linked text or an optional string. A dangling reference
 *  or an ill-typed field must still reach the decoder and warn. */
export const READ_SCRIPT_CALLS = `SELECT ${EVENT_POSITION}, e.type, e.version,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM event_blob b
      WHERE b."commit" = e."commit" AND b.inline = 1) THEN e.data
    WHEN NOT json_valid(e.data) THEN e.data
    WHEN EXISTS (
      SELECT 1 FROM json_tree(e.data) field
      WHERE (field.key = '$b' AND NOT EXISTS (
        SELECT 1 FROM event_blob b JOIN blob USING (digest)
        WHERE b."commit" = e."commit" AND b.inline = 1 AND b.digest = field.value))
        OR (field.path = '$.payload.result' AND field.key IN ('output','summary')
          AND CASE field.type WHEN 'text' THEN 0
            WHEN 'object' THEN field.value ->> '$.$b' IS NULL ELSE 1 END)
    ) THEN e.data
    WHEN e.type = 'script.call' AND e.version = ${ROW_KINDS['script.call'].version}
      THEN json_replace(e.data, '$.payload.input', NULL)
    WHEN e.type = 'tool.result' AND e.version = ${ROW_KINDS['tool.result'].version}
        AND e.data ->> '$.payload.callId' <> ?
      THEN json_remove(json_replace(e.data, '$.payload.result.value',
        json_object('files', e.data -> '$.payload.result.value.files')),
        '$.payload.result.output', '$.payload.result.summary')
    ELSE e.data END AS data
  FROM ${EVENT_FROM} WHERE s.kind = ? AND s.logical_id = ?
    AND e.type IN ('script.call', 'tool.result') ORDER BY e.seq`;

/** Read one launch or result at its exact commit. Closing the run or
 *  replacing it under the same id hides that record. */
export const READ_BODY = `SELECT e."commit", e.data FROM ${EVENT_FROM}
  WHERE e."commit" = ? AND e.seq = ? AND e.type = ?
    AND e.version = CASE e.type WHEN 'run.config' THEN ${ROW_KINDS['run.config'].version}
      WHEN 'run.end' THEN ${ROW_KINDS['run.end'].version} END
    AND s.kind = 'run' AND s.logical_id = ? AND s.closed_by IS NULL`;

/** A run's aggregate as its two columns. */
export const aggregateColumns = (
  id: RunId,
): readonly [kind: string, logicalId: string] => ['run', id];

/** Aggregates as the JSON array of `[kind, logicalId]` pairs a statement
 *  binds with `json_each(?)`. */
export const aggregateList = (ids: readonly RunId[]): string =>
  JSON.stringify(ids.map(aggregateColumns));

const hasKind = (type: string): type is SessionRowDraft['type'] =>
  Object.hasOwn(ROW_KINDS, type);

/** Why this build skips a row, or null for one it reads. */
function skipReason(row: typeof RowSchema.Type): string | null {
  // Every aggregate this build writes is a run's.
  if (row.kind !== 'run') return `it belongs to a ${row.kind} aggregate`;
  if (!hasKind(row.type)) return 'this build has no such row kind';
  // A value selected by this build's projection has no stored version.
  const { version } = ROW_KINDS[row.type];
  const at = row.version ?? version;
  return at === version
    ? null
    : `it is at version ${at}; this build reads version ${version}`;
}

const decodeDraft = Schema.decodeUnknownSync(SessionRowDraftSchema);
/** Validate the draft before its transaction. The schema leaves the
 *  separately stored media out of the committed row. */
export const prepareEventDraft = (input: WithBlobs<SessionRowDraft>) => ({
  draft: decodeDraft(input),
  blobs: input.blobs,
});

/** Encode the row once, after SQLite has supplied the parent's identity
 *  or the descendants a deletion owns. Compress only absent blobs. */
export function encodeDraft(
  draft: SessionRowDraft,
  brought: readonly DraftBlob[] = [],
) {
  const { type, aggregateId: _key, ...payload } = draft;
  const { version } = ROW_KINDS[type];
  let stored: object = payload;
  if (draft.type === 'context.blob') {
    const { digest, value } = draft.payload;
    const canonical = stableStringify(value);
    if (sha256Hex(canonical) !== digest)
      throw new Error(`The context blob ${digest} does not hash to its digest`);
    stored = { ...payload, payload: { digest, value: canonical } };
  }
  const blobs = new Map<string, () => Uint8Array>();
  const links = new Map<string, number>();
  for (const blob of brought) {
    const { digest, json } = TextBlob.encode(blob);
    links.set(digest, 0);
    if (json !== undefined)
      blobs.set(digest, () => zstdCompressSync(json, ZSTD_LEVEL_3));
  }
  // The replacer sees each value (after `toJSON`) before its children.
  const data = JSON.stringify(stored, (_key, value: unknown) => {
    if (typeof value === 'string' && value.length >= 4096) {
      const json = JSON.stringify(value);
      const digest = sha256Hex(json);
      blobs.set(digest, () => zstdCompressSync(json, ZSTD_LEVEL_3));
      links.set(digest, 1);
      return { $b: digest };
    }
    if (!Predicate.isObject(value)) return value;
    return renameRefShaped(value, (key) => `$${key}`);
  });
  return { type, version, data, blobs, links };
}

/** Where a row or a blob failed, never its stored text (a JSON parse error
 *  quotes it). */
export function causeOf(error: unknown): string {
  if (error instanceof SyntaxError) return 'not JSON';
  // The rendered issue names what was expected and where, never the value.
  if (error instanceof Schema.SchemaError)
    return error.message.replaceAll(/\s*\n\s*/g, ' ');
  return String(error);
}

/** A selected row's columns, as `EVENT_COLUMNS` names them. */
const RowSchema = Schema.Struct({
  commit: Schema.Int,
  kind: Schema.String,
  logicalId: Schema.String,
  uid: Schema.NullOr(Schema.String),
  seq: Schema.Int,
  type: Schema.String,
  version: Schema.NullOr(PositiveIntSchema),
  parent: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  at: Schema.Int,
  data: Schema.NullOr(Schema.String),
});
export const readSqlRow = Schema.decodeUnknownSync(RowSchema);
/** Texts addressed by digest, verified on read. Each row sees only the
 *  addresses its own links supplied. */
export type Blobs = ReadonlyMap<string, Result.Result<string, string>>;

/** The string stored under `digest`, or why there is none: the store does
 *  not hold it, or its bytes do not read. */
export const blobText = (
  blobs: Blobs,
  digest: string,
): Result.Result<string, string> =>
  blobs.get(digest) ?? Result.fail(`Blob ${digest} is missing`);

const jsonObject = Schema.decodeUnknownSync(Schema.JsonObject);
const readText = Schema.decodeUnknownSync(Schema.String);
const readDigest = Schema.decodeUnknownSync(Sha256Schema);
const readEvent = Schema.decodeUnknownResult(SessionRowSchema);
const readContent = Schema.decodeUnknownSync(StoredTurnSchema.fields.content);

/** `data`, its references inflated from `blobs` (one that does not read
 *  throws why) and its escaped keys restored. */
function parseData(data: string, blobs: Blobs): unknown {
  if (!/"\$+b":/.test(data)) return JSON.parse(data);
  return JSON.parse(data, (_key, value: unknown) => {
    if (!Predicate.isObject(value)) return value;
    if (!('$b' in value)) return renameRefShaped(value, (key) => key.slice(1));
    const text = blobText(blobs, readDigest(value.$b));
    if (Result.isFailure(text)) throw new Error(text.failure);
    return text.success;
  });
}

const readConfig = Schema.decodeUnknownSync(RunRecordFieldsSchema);
/** One launch summary for both a live write and a listing rebuild.
 * A delegated task's display text can redact its instruction. */
export function listedConfig(
  config: RunRecord,
  child: boolean,
): typeof ListedConfigSchema.Type {
  if (!isAgentRunRecord(config)) return config;
  return {
    ...Struct.pick(config, LISTED_AGENT_FIELDS),
    messageSource:
      config.messageSource &&
      Struct.pick(config.messageSource, ['service', 'deliveryId']),
    assignment:
      child && !config.script
        ? truncateSummary(config.displayInstruction ?? config.instruction, 80)
        : '',
    program: programOf(config)?.name ?? null,
  };
}

/** A child can end without a transcript. Activity still shows its answer. */
export function listedEnd<T extends typeof RunEndRowSchema.Type>(
  { output, ...status }: T,
  child: boolean,
) {
  return child && output.response
    ? { ...status, preview: truncateSummary(output.response, 180) }
    : status;
}

/** The complete validated launch at the listed commit. */
export function decodeConfig(data: unknown, blobs: Blobs) {
  return readConfig(jsonObject(parseData(readText(data), blobs)).config);
}

const readEnd = Schema.decodeUnknownSync(RunEndRowSchema);
/** Decode and validate the complete terminal result at its own commit. */
export function decodeEnd(data: unknown, blobs: Blobs) {
  return readEnd(jsonObject(parseData(readText(data), blobs)));
}

/** A row this build does not read, and why. */
interface SkippedRow {
  readonly type: string;
  readonly reason: string;
  /** A readable format whose stored content failed validation. */
  readonly damaged?: true;
}

/** The event a projection indexes. Check the stored row and its blobs
 *  independently of which plugins the process rebuilding the index loads. */
export function decodeStoredRow(
  row: typeof RowSchema.Type,
  blobs: Blobs,
): Result.Result<SessionRow, SkippedRow> {
  const refused = skipReason(row);
  if (refused !== null) return Result.fail({ type: row.type, reason: refused });
  const skip = (reason: string) =>
    Result.fail({ type: row.type, reason, damaged: true as const });
  if (row.data === null) return skip('its display projection is absent');
  let { type } = row;
  let data: object;
  try {
    const stored = jsonObject(parseData(row.data, blobs));
    data = stored;
    if (type === 'model.message' && row.version === null) {
      type = 'response';
      data = {
        responseId: stored.responseId,
        text: turnText({ content: readContent(stored.content) }),
      };
    }
    // Only a projection rebuild reads the original launch or end here.
    if (row.parent !== undefined) {
      const child = row.parent !== null;
      if (row.type === 'run.config')
        data = {
          ...stored,
          config: listedConfig(readConfig(stored.config), child),
        };
      if (row.type === 'run.end') data = listedEnd(readEnd(stored), child);
    }
    if (row.type === 'context.blob') {
      const field = jsonObject(stored.payload);
      // The value is stored canonical, so its text hashes to its address.
      const text = readText(field.value);
      if (sha256Hex(text) !== field.digest) throw new Error('digest mismatch');
      data = { ...data, payload: { ...field, value: JSON.parse(text) } };
    }
  } catch (error) {
    return skip(causeOf(error));
  }
  const parsed = readEvent({
    ...data,
    ...(type === 'run.start' && { uid: row.uid }),
    aggregateId: row.logicalId,
    seq: row.seq,
    commit: row.commit,
    at: row.at,
    type,
  });
  return Result.isSuccess(parsed)
    ? Result.succeed(parsed.success)
    : skip(causeOf(parsed.failure));
}

/** Interpret a fact only when reading it for this process. A skipped
 *  version must not hide the latest commit from another reader. */
export function decodeRow(
  row: typeof RowSchema.Type,
  factKinds: FactKinds,
  blobs: Blobs,
): Result.Result<SessionRow, SkippedRow> {
  const parsed = decodeStoredRow(row, blobs);
  if (Result.isFailure(parsed) || parsed.success.type !== 'plugin.fact')
    return parsed;
  return readPluginFact(parsed.success, factKinds);
}

/** Apply this process's plugin reader to an already selected fact. */
export function readPluginFact(
  event: Extract<SessionRow, { type: 'plugin.fact' }>,
  factKinds: FactKinds,
): Result.Result<SessionRow, SkippedRow> {
  const name = factName(event);
  const factKind = factKinds[name];
  if (factKind === undefined)
    return Result.succeed({
      ...event,
      unavailable: unavailableFactReason(event),
    });
  const skip = (reason: string) =>
    Result.fail({ type: `plugin.fact/${name}`, reason });
  if (factKind === 'retired') return skip('its plugin retired the kind');
  if (event.version !== factKind.version)
    return skip(
      `it is at version ${event.version}; this build reads version ${factKind.version}`,
    );
  const checked = Schema.decodeUnknownResult(factKind.schema)(event.value);
  return Result.isFailure(checked)
    ? skip(causeOf(checked.failure))
    : Result.succeed(event);
}
