/**
 * The row codec: the one module that knows a stored shape. It turns a validated draft
 * into the column tuple `Database` inserts, and a selected column tuple back
 * into a typed event or a typed rejection, so nothing above it sees a `version`, a
 * `data` text, an integer aggregate id or the `blob` table, and nothing
 * below it reads a payload field.
 *
 * - **Versions.** A row is written at its kind's version (`ROW_KINDS`) and
 *   read at it, or from an earlier version `UPGRADES` steps up to it; one
 *   below that is an earlier build's row, and `stored_kind` records the
 *   highest version each kind (a plugin's kind and the current values among
 *   them) was written at. That table is the store
 *   gate (`storeGate`): a store holding a kind or version this build does
 *   not read is refused whole, never read in part. A row that does not
 *   decode fails its read, naming itself.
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
 *   (a plugin's own aggregate, which an earlier build wrote) is an earlier
 *   build's.
 */
import { constants, zstdCompressSync } from 'node:zlib';
import stableStringify from 'safe-stable-stringify';
import { Effect, Predicate, Result, Schema } from 'effect';
import {
  CURRENT_VALUE_VERSION,
  RETIRED_ROW_KINDS,
  ROW_KINDS,
  SessionRowDraftSchema,
  SessionRowSchema,
  unavailableFactReason,
  type RunId,
  type SessionRow,
  type SessionRowDraft,
  factName,
  FactNameSchema,
  PositiveIntSchema,
} from '@shared/schemas';
import {
  DatabaseRowCorrupt,
  DatabaseRowEarlier,
  DatabaseStoreNewer,
} from '@shared/session/database';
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
  /** The `stored_kind` entries the row records ({@link UPSERT_KINDS}): its
   *  kind at its version, and a plugin fact's own kind at the fact's. */
  readonly kinds: readonly (readonly [type: string, version: number])[];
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

/** One step of a row's data from a version to the next. */
type Upgrade = (
  data: Record<string, Schema.Json>,
) => Record<string, Schema.Json>;

/**
 * How a row a released build wrote at an earlier version of its kind reads
 * at the current one: per kind, the step from each version to the next,
 * applied to the row's data as it is read. The stored row is never
 * rewritten, so the release that wrote it reads it still.
 */
const UPGRADES: Partial<
  Record<SessionRowDraft['type'], Readonly<Record<number, Upgrade>>>
> = {
  // 1.0.0-preview.9 wrote version 3, with a tool edit's line counts as two
  // fields; version 4 holds them as one `lineChanges` record.
  'request.opened': {
    3: (data) => {
      const payload = jsonObject(data.payload);
      if (payload.kind !== 'toolEdit') return data;
      const { addedLines, removedLines, ...edit } = jsonObject(payload.data);
      return {
        ...data,
        payload: {
          ...payload,
          data: {
            ...edit,
            lineChanges: { added: addedLines, removed: removedLines },
          },
        },
      };
    },
  },
};

/** The lowest version of `type` this build reads: the one from which the
 *  steps of `UPGRADES` reach the current version without a gap. */
function readsFrom(type: SessionRowDraft['type']): number {
  const steps = UPGRADES[type];
  let from = ROW_KINDS[type].version;
  while (steps?.[from - 1] !== undefined) from -= 1;
  return from;
}

/** Why this build refuses a row (an earlier build's, a newer build's, or
 *  damaged), `retired` for a display row it skips, or null for one it reads. */
function rowRejection({
  commit,
  type,
  version: stored,
}: typeof RowSchema.Type) {
  const retired = RETIRED_ROW_KINDS.get(type);
  if (retired === 'display') return 'retired' as const;
  if (retired === 'execution') return new DatabaseRowEarlier({ commit, type });
  if (!hasKind(type))
    return new DatabaseRowCorrupt({ commit, type, detail: 'an unknown kind' });
  // The listing's spend, read off `run_usage`, has no version: this
  // build's projection wrote it.
  const { version } = ROW_KINDS[type];
  const at = stored ?? version;
  if (at > version) return new DatabaseStoreNewer({ type, version: at });
  if (at < readsFrom(type)) return new DatabaseRowEarlier({ commit, type });
  return null;
}

/**
 * The query, with its parameter, for the runs holding a row an earlier
 * build wrote: each run's first such row of each kind, in the kinds'
 * order, bound as one `json_each(?)` list of `[type, version]` pairs, the
 * version each kind reads from: none of a retired execution kind (an
 * earlier build wrote every row of it), and its own of a kind past its
 * first version. `CROSS JOIN` keeps the list outermost, so each kind is
 * one range of `event_type_commit`.
 */
export const EARLIER_RUNS: readonly [string, readonly unknown[]] =
  Object.freeze([
    `SELECT s.logical_id AS logicalId, min(e."commit") AS "commit",
      e.type AS type FROM json_each(?) k
    CROSS JOIN event e ON e.type = k.value ->> 0 AND e.version < k.value ->> 1
    ${EVENT_JOINS}
    WHERE s.kind = 'run'
    GROUP BY k.key, s.logical_id ORDER BY k.key`,
    Object.freeze([
      JSON.stringify([
        ...[...RETIRED_ROW_KINDS].flatMap(([type, fed]) =>
          fed === 'execution' ? [[type, Number.MAX_SAFE_INTEGER]] : [],
        ),
        ...Object.keys(ROW_KINDS).flatMap((type) => {
          const from = hasKind(type) ? readsFrom(type) : 1;
          return from > 1 ? [[type, from]] : [];
        }),
      ]),
    ]),
  ]);

/**
 * The query, with its parameter, for the runs holding a plugin fact an
 * earlier build wrote, each with its first such fact, or null when no kind
 * of `factKinds` can hold one: bound as one `json_each(?)` list of
 * `[plugin/kind, version]` pairs, the version each kind reads from: none of
 * a retired kind, its own of a kind past its first version. A payload whose
 * `plugin`, `kind` and `version` are not a JSON object's two strings and an
 * integer is left to `decodeRow` (`CASE` reads the JSON only once it is
 * valid). Large strings are blob references, so the header is read without
 * inflating any.
 */
export function earlierFactRuns(
  factKinds: FactKinds,
): readonly [string, readonly unknown[]] | null {
  const floors = Object.entries(factKinds).flatMap(([name, factKind]) => {
    if (factKind === 'retired') return [[name, Number.MAX_SAFE_INTEGER]];
    return factKind.version > 1 ? [[name, factKind.version]] : [];
  });
  if (floors.length === 0) return null;
  return [
    `SELECT s.logical_id AS logicalId, min(e."commit") AS "commit",
      'plugin.fact/' || (k.value ->> 0) AS type
    FROM event e CROSS JOIN json_each(?) k ${EVENT_JOINS}
    WHERE s.kind = 'run' AND e.type = 'plugin.fact'
      AND CASE WHEN json_valid(e.data) THEN
        json_type(e.data, '$.plugin') = 'text'
        AND json_type(e.data, '$.kind') = 'text'
        AND json_type(e.data, '$.version') = 'integer'
        AND (e.data ->> '$.plugin') || '/' || (e.data ->> '$.kind')
          = k.value ->> 0
        AND e.data ->> '$.version' < k.value ->> 1
      ELSE 0 END
    GROUP BY s.logical_id`,
    [JSON.stringify(floors)],
  ];
}

/**
 * The runs an aggregate of another kind than a run's hangs under (a
 * plugin's own aggregate an earlier build wrote, collected with its run),
 * each with that aggregate's first row: what the run decided from those
 * rows is not in this build's view of it, so the run reads as an earlier
 * build's.
 */
export const EARLIER_AGGREGATE_PARENTS = `SELECT p.logical_id AS logicalId,
    min(e."commit") AS "commit", e.type AS type
  FROM event_sequence s
  JOIN event_sequence p ON p.id = s.parent_id AND p.kind = 'run'
  JOIN event e ON e.aggregate = s.id
  WHERE s.kind <> 'run'
  GROUP BY p.logical_id`;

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
    kinds: [
      [type, version],
      ...(draft.type === 'plugin.fact'
        ? [[pluginKind(draft.plugin, draft.kind), draft.version] as const]
        : []),
    ],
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

/** A selected row as its event (undefined: a retired display row), or why
 *  not; a plugin fact this build lacks reads as written (`unavailable`). */
export function decodeRow(
  input: SqlRow,
  factKinds: FactKinds,
  blobs: Blobs,
): Result.Result<
  SessionRow | undefined,
  DatabaseStoreNewer | DatabaseRowCorrupt | DatabaseRowEarlier
> {
  const row = Schema.decodeUnknownSync(RowSchema)(input);
  const corrupt = (error: unknown, type = row.type) =>
    Result.fail(
      new DatabaseRowCorrupt({
        commit: row.commit,
        type,
        detail: causeOf(error),
      }),
    );
  // Every aggregate this build writes is a run's.
  if (row.kind !== 'run')
    return Result.fail(
      new DatabaseRowEarlier({ commit: row.commit, type: row.type }),
    );
  const refused = rowRejection(row);
  if (refused === 'retired') return Result.succeed(undefined);
  if (refused !== null) return Result.fail(refused);
  let data: Record<string, Schema.Json>;
  try {
    data = jsonObject(parseData(row.data, blobs));
    const { type, version: stored } = row;
    if (hasKind(type) && stored !== null)
      for (let at = stored; at < ROW_KINDS[type].version; at += 1) {
        const step = UPGRADES[type]?.[at];
        if (step !== undefined) data = step(data);
      }
    if (row.type === 'context.blob') {
      const field = jsonObject(data.payload);
      // The value is stored canonical, so its text hashes to its address.
      const text = Schema.decodeUnknownSync(Schema.String)(field.value);
      if (sha256Hex(text) !== field.digest) throw new Error('digest mismatch');
      data = { ...data, payload: { ...field, value: JSON.parse(text) } };
    }
  } catch (error) {
    return corrupt(error);
  }
  const parsed = Schema.decodeUnknownResult(SessionRowSchema)({
    ...data,
    aggregateId: row.logicalId,
    seq: row.seq,
    commit: row.commit,
    at: row.at,
    type: row.type,
  });
  if (!Result.isSuccess(parsed)) return corrupt(parsed.failure);
  const event = parsed.success;
  if (event.type !== 'plugin.fact') return Result.succeed(event);
  // A plugin fact against its kind: read as written when this build lacks
  // the kind, refused at another version, and a kind its plugin retired is
  // an earlier build's (`earlierFactRuns` finds those by the same rule).
  const type = pluginKind(event.plugin, event.kind);
  const factKind = factKinds[factName(event)];
  if (factKind === undefined)
    return Result.succeed({
      ...event,
      unavailable: unavailableFactReason(event),
    });
  if (factKind !== 'retired' && event.version > factKind.version)
    return Result.fail(
      new DatabaseStoreNewer({ type, version: event.version }),
    );
  if (factKind === 'retired' || event.version < factKind.version)
    return Result.fail(new DatabaseRowEarlier({ commit: row.commit, type }));
  const checked = Schema.decodeUnknownResult(factKind.schema)(event.value);
  if (Result.isFailure(checked)) return corrupt(checked.failure, type);
  return Result.succeed(event);
}

/** The `stored_kind` entry a plugin value is recorded under: each fact kind
 *  versions its kind on its own. */
const pluginKind = (plugin: string, kind: string): string =>
  `plugin.fact/${factName({ plugin, kind })}`;

/** The `stored_kind` entry every current value is recorded under. */
const CURRENT_VALUE_KIND = 'current_value';

/** What a current-value write binds to {@link UPSERT_KINDS}: this build's
 *  version of every value. */
export const VALUE_KINDS = JSON.stringify([
  [CURRENT_VALUE_KIND, CURRENT_VALUE_VERSION],
]);

/** Record the kinds written, bound as one `json_each(?)` array of
 *  `[type, version]` pairs; a kind keeps the highest version written. */
export const UPSERT_KINDS = `INSERT INTO stored_kind (type, version)
  SELECT value ->> 0, value ->> 1 FROM json_each(?) WHERE true
  ON CONFLICT(type) DO UPDATE
  SET version = max(stored_kind.version, excluded.version)`;

/** The highest `stored_kind` version this build reads: `Infinity` for a
 *  plugin kind it lacks or retired (`decodeRow` reads its rows), 0 for a
 *  core one. */
function readableVersion(type: string, factKinds: FactKinds): number {
  if (type === CURRENT_VALUE_KIND) return CURRENT_VALUE_VERSION;
  if (type.startsWith('plugin.fact/')) {
    const factKind =
      factKinds[
        Schema.decodeUnknownSync(FactNameSchema)(
          type.slice('plugin.fact/'.length),
        )
      ];
    return factKind === undefined || factKind === 'retired'
      ? Infinity
      : factKind.version;
  }
  if (RETIRED_ROW_KINDS.has(type)) return Infinity;
  return hasKind(type) ? ROW_KINDS[type].version : 0;
}

const decodeStoredKind = Schema.decodeUnknownSync(
  Schema.Struct({ type: Schema.String, version: Schema.Int }),
);

/**
 * The store gate: fails on the first kind `stored_kind` names at a version
 * this build does not read. Run at open and inside every write transaction,
 * so no build reads part of a store or writes beside rows it cannot read.
 */
export const storeGate = Effect.fn('rowCodec.storeGate')(function* <E>(
  exec: (statement: string) => Effect.Effect<readonly SqlRow[], E>,
  factKinds: FactKinds,
): Effect.fn.Return<void, E | DatabaseStoreNewer> {
  for (const input of yield* exec('SELECT type, version FROM stored_kind')) {
    const { type, version } = decodeStoredKind(input);
    if (version > readableVersion(type, factKinds))
      return yield* new DatabaseStoreNewer({ type, version });
  }
});
