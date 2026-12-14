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
import { Predicate, Result, Schema } from 'effect';
import {
  ROW_KINDS,
  SessionRowDraftSchema,
  SessionRowSchema,
  unavailableFactReason,
  type RunId,
  type SessionRow,
  type SessionRowDraft,
  factName,
  PositiveIntSchema,
} from '@shared/schemas';
import type { DraftBlob, WithBlobs } from '@shared/session/historyTurns';
import type { FactKinds } from '@tools/plugins';
import { blobAddress, sha256Hex } from '@utils/core/idHash';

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

/** The column tuple every event read selects over {@link EVENT_FROM}. */
export const EVENT_COLUMNS = `e."commit" AS "commit", s.kind AS kind,
  s.logical_id AS logicalId, e.seq AS seq, e.type AS type,
  e.version AS version, e.at AS at, e.data AS data`;
/** An event `e`'s aggregate key, joined on. */
export const EVENT_JOINS = `JOIN event_sequence s ON s.id = e.aggregate`;
/** An event with its aggregate's key. */
export const EVENT_FROM = `event e ${EVENT_JOINS}`;

/** A draft as `Database` inserts it, with the blobs it references. */
export interface EncodedRow {
  readonly type: string;
  readonly version: number;
  readonly data: string;
  /** The blobs to store with the row: `inline` ones are strings the codec
   *  moved out of the row, which a read inflates back; the others are
   *  media the draft brought, addressed by the row and never inflated. */
  readonly blobs: readonly {
    digest: string;
    value: Uint8Array;
    inline: boolean;
  }[];
  /** Media the row names that the store already holds: linked to the row,
   *  so collection keeps them while it lives. */
  readonly references: readonly string[];
}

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
  // The listing's spend, read off `run_usage`, has no version: this
  // build's projection wrote it.
  const { version } = ROW_KINDS[row.type];
  const at = row.version ?? version;
  return at === version
    ? null
    : `it is at version ${at}; this build reads version ${version}`;
}

/** Validate a draft and encode it at its kind's current version, with the
 *  blobs it brings. Throws on a draft that does not parse, is not JSON, or
 *  whose blob does not hash to its digest. */
export function prepareEventDraft(input: WithBlobs<SessionRowDraft>): {
  readonly draft: SessionRowDraft;
  readonly row: EncodedRow;
} {
  const { blobs = [], ...rest } = input;
  const draft = Schema.decodeUnknownSync(SessionRowDraftSchema)(rest);
  return { draft, row: encodeDraft(draft, blobs) };
}

export function encodeDraft(
  draft: SessionRowDraft,
  brought: readonly DraftBlob[] = [],
): EncodedRow {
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
  const blobs = new Map<string, string>();
  const inlined = new Set<string>();
  const references = new Set<string>();
  for (const { digest, text } of brought) {
    if (text === undefined) references.add(digest);
    else if (blobAddress(text) !== digest)
      throw new Error(`The blob ${digest} does not hash to its address`);
    else blobs.set(digest, JSON.stringify(text));
  }
  // The replacer sees each value (after `toJSON`) before its children.
  const data = JSON.stringify(stored, (_key, value: unknown) => {
    if (typeof value === 'string' && value.length >= 4096) {
      const json = JSON.stringify(value);
      const digest = sha256Hex(json);
      blobs.set(digest, json);
      inlined.add(digest);
      return { $b: digest };
    }
    if (!Predicate.isObject(value)) return value;
    return renameRefShaped(value, (key) => `$${key}`);
  });
  return {
    type,
    version,
    data,
    blobs: Array.from(blobs, ([digest, text]) => ({
      digest,
      value: zstdCompressSync(text, ZSTD_LEVEL_3),
      inline: inlined.has(digest),
    })),
    references: [...references].filter((digest) => !blobs.has(digest)),
  };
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
export const RowSchema = Schema.Struct({
  commit: Schema.Int,
  kind: Schema.String,
  logicalId: Schema.String,
  seq: Schema.Int,
  type: Schema.String,
  version: Schema.NullOr(PositiveIntSchema),
  at: Schema.Int,
  data: Schema.String,
});
/** A batch's blobs the reader fetched, by digest: each one's string,
 *  inflated and verified, or why it does not read. */
export type Blobs = ReadonlyMap<string, Result.Result<string, string>>;

/** The string stored under `digest`, or why there is none: the store does
 *  not hold it, or its bytes do not read. */
export const blobText = (
  blobs: Blobs,
  digest: string,
): Result.Result<string, string> =>
  blobs.get(digest) ?? Result.fail(`Blob ${digest} is missing`);

const jsonObject = Schema.decodeUnknownSync(Schema.JsonObject);

/** `data`, its references inflated from `blobs` (one that does not read
 *  throws why) and its escaped keys restored. */
function parseData(data: string, blobs: Blobs): unknown {
  if (!/"\$+b":/.test(data)) return JSON.parse(data);
  return JSON.parse(data, (_key, value: unknown) => {
    if (!Predicate.isObject(value)) return value;
    if (!('$b' in value)) return renameRefShaped(value, (key) => key.slice(1));
    const text = blobText(blobs, String(value.$b));
    if (Result.isFailure(text)) throw new Error(text.failure);
    return text.success;
  });
}

/** A row this build does not read, and why. */
export interface SkippedRow {
  readonly type: string;
  readonly reason: string;
}

/** A selected row as its event, or why it is skipped; a plugin fact of a
 *  plugin this process does not load reads as written (`unavailable`). */
export function decodeRow(
  input: SqlRow,
  factKinds: FactKinds,
  blobs: Blobs,
): Result.Result<SessionRow, SkippedRow> {
  const row = Schema.decodeUnknownSync(RowSchema)(input);
  const skip = (reason: string, type = row.type) =>
    Result.fail({ type, reason });
  const refused = skipReason(row);
  if (refused !== null) return skip(refused);
  let data: Record<string, Schema.Json>;
  try {
    data = jsonObject(parseData(row.data, blobs));
    if (row.type === 'context.blob') {
      const field = jsonObject(data.payload);
      // The value is stored canonical, so its text hashes to its address.
      const text = Schema.decodeUnknownSync(Schema.String)(field.value);
      if (sha256Hex(text) !== field.digest) throw new Error('digest mismatch');
      data = { ...data, payload: { ...field, value: JSON.parse(text) } };
    }
  } catch (error) {
    return skip(causeOf(error));
  }
  const parsed = Schema.decodeUnknownResult(SessionRowSchema)({
    ...data,
    aggregateId: row.logicalId,
    seq: row.seq,
    commit: row.commit,
    at: row.at,
    type: row.type,
  });
  if (!Result.isSuccess(parsed)) return skip(causeOf(parsed.failure));
  const event = parsed.success;
  if (event.type !== 'plugin.fact') return Result.succeed(event);
  // A plugin fact against its kind: read as written when this process does
  // not load its plugin, skipped at another version or once retired.
  const type = `plugin.fact/${factName(event)}`;
  const factKind = factKinds[factName(event)];
  if (factKind === undefined)
    return Result.succeed({
      ...event,
      unavailable: unavailableFactReason(event),
    });
  if (factKind === 'retired') return skip('its plugin retired the kind', type);
  if (event.version !== factKind.version)
    return skip(
      `it is at version ${event.version}; this build reads version ${factKind.version}`,
      type,
    );
  const checked = Schema.decodeUnknownResult(factKind.schema)(event.value);
  if (Result.isFailure(checked)) return skip(causeOf(checked.failure), type);
  return Result.succeed(event);
}
