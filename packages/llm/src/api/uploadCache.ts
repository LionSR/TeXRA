// Node imports
import { hash } from 'node:crypto';

// Third-party imports
import {
  Clock,
  Effect,
  Result,
  Schema,
  SchemaGetter,
  type Scope,
} from 'effect';

// Local imports - canonical model contract
import { FileUploadSchema, type FileUpload } from '../turn.js';
import { invalidRequest, ModelError } from '../errors.js';

/**
 * Time allowed between lowering a turn and the provider resolving its file
 * ids, so an upload that would expire while the request is in flight lowers
 * from bytes instead. A TeXRA margin, not a provider figure.
 */
const EXPIRY_MARGIN_MS = 60_000;

/**
 * How long a binding's release waits, in all, for the provider to delete the
 * files it uploaded. The deletes run concurrently, so this bounds the whole
 * release rather than each file; a release runs as the run's scope closes and
 * must not hold that close open.
 */
const RELEASE_DEADLINE = '10 seconds';

/** What one upload left on the provider: its id and, in epoch
 *  milliseconds, when the provider will drop it (`null` for never). Each
 *  files endpoint's own response schema decodes to this shape. */
const UploadedSchema = Schema.Struct({
  fileId: Schema.String,
  expiresAtMs: Schema.NullOr(Schema.Number),
});
type Uploaded = typeof UploadedSchema.Type;

/**
 * Reads a Files API create response into {@link UploadedSchema}. The SDK's
 * type is not a check on the JSON, so a missing or empty id, or an expiry
 * that is not the shape `expiresAt` accepts (absent or `null` means the file
 * does not expire), is a malformed response: the upload counts as failed and
 * the bytes are sent. Each provider states its expiry differently (RFC 3339
 * against whole Unix seconds), so it passes its own field schema and the
 * conversion to epoch milliseconds; the decode is one-way.
 */
export const uploadedFileSchema = <S extends Schema.Top>(
  expiresAt: S,
  toMs: (value: S['Type']) => number,
) =>
  Schema.Struct({
    id: Schema.NonEmptyString,
    expires_at: Schema.optional(Schema.NullOr(expiresAt)),
  }).pipe(
    Schema.decodeTo(UploadedSchema, {
      decode: SchemaGetter.transform((file) => ({
        fileId: file.id,
        expiresAtMs: file.expires_at == null ? null : toMs(file.expires_at),
      })),
      encode: SchemaGetter.forbidden(() => 'decode-only'),
    }),
  );

/** A document part or upload with its original bytes. */
export type FileSource = Pick<FileUpload, 'base64'>;

/** A binding's current file id for a document, or null to send its bytes. */
export type FileIdFor = (file: FileSource) => string | null;

/**
 * One binding's uploads, held in memory and nowhere else. The key is a
 * SHA-256 digest of the bytes, so a document sent again in a later round
 * finds its id; the binding is the cache itself, so an id is only ever sent
 * on the model that uploaded it, and a new binding starts empty.
 */
export interface UploadCache {
  /**
   * The lookup one lowering consults, read against one clock reading: the
   * live file id for some bytes, or `null` to send the bytes.
   */
  readonly fileIds: Effect.Effect<FileIdFor>;
  readonly uploadFile: (file: FileUpload) => Effect.Effect<void, ModelError>;
}

/** What a binding supplies of its provider's Files API. */
interface FilesApi {
  /** Names the provider in the malformed-response message. */
  readonly providerName: string;
  readonly model: string;
  /**
   * How this binding sends one Files request: the headers it carries (a
   * session's token) and its rejection as this binding's enriched
   * `ModelError`.
   */
  readonly request: <A>(
    call: (
      signal: AbortSignal,
      headers: Readonly<Record<string, string>>,
    ) => Promise<A>,
  ) => Effect.Effect<A, ModelError>;
  /**
   * The create response's id and expiry, in canonical form. Each provider
   * states its expiry differently (RFC 3339 against whole Unix seconds), so
   * the schema that reads it is the binding's, not this helper's.
   */
  readonly parseUploaded: (
    raw: unknown,
  ) => Result.Result<Uploaded, Schema.SchemaError>;
  readonly create: (
    file: FileUpload,
    signal: AbortSignal,
    headers: Readonly<Record<string, string>>,
  ) => Promise<unknown>;
  readonly remove: (
    fileId: string,
    signal: AbortSignal,
    headers: Readonly<Record<string, string>>,
  ) => Promise<unknown>;
}

/**
 * One binding's Files API cache. Its scope deletes every uploaded id under
 * one deadline and reports anything the provider did not confirm deleted.
 * The providers supply their SDK calls and expiry decoding; malformed
 * replies and an already-absent file on deletion are handled here.
 */
export const filesApiUploads = Effect.fn('llm.uploads')(function* (
  provider: FilesApi,
): Effect.fn.Return<UploadCache, never, Scope.Scope> {
  const send = Effect.fnUntraced(function* (upload: FileUpload) {
    const created = yield* provider.request((signal, headers) =>
      provider.create(upload, signal, headers),
    );
    const parsed = provider.parseUploaded(created);
    if (!Result.isSuccess(parsed))
      return yield* new ModelError({
        kind: 'provider-rejection',
        message: `${provider.providerName} returned an upload without a usable file id.`,
        cause: parsed.failure,
      });
    return parsed.success;
  });
  const remove = (fileId: string) =>
    provider
      .request((signal, headers) => provider.remove(fileId, signal, headers))
      .pipe(
        Effect.asVoid,
        Effect.catchIf(
          (error) => error.status === 404,
          () => Effect.void,
        ),
      );

  // Retain a digest only while a request still holds its document. A
  // restored caller-owned part can change between uses.
  const digests = new WeakMap<FileSource, { base64: string; digest: string }>();
  function digestOf(file: FileSource) {
    const { base64 } = file;
    const known = digests.get(file);
    if (known && known.base64 === base64) return known.digest;
    const digest = hash('sha256', base64, 'hex');
    digests.set(file, { base64, digest });
    return digest;
  }
  /** Each digest's upload: its file once the provider answered, or
   *  `uploading` while one fiber's request for it is out. */
  const uploads = new Map<string, Uploaded | 'uploading'>();
  let released = false;

  /** Whether a request sent at `nowMs` can still name the entry's file. */
  const live = ({ expiresAtMs }: Uploaded, nowMs: number) =>
    expiresAtMs === null || expiresAtMs - EXPIRY_MARGIN_MS > nowMs;

  const fileIds = Effect.map(
    Clock.currentTimeMillis,
    (nowMs) =>
      (file: FileSource): string | null => {
        if (uploads.size === 0) return null;
        const entry = uploads.get(digestOf(file));
        if (entry === undefined || entry === 'uploading') return null;
        return live(entry, nowMs) ? entry.fileId : null;
      },
  );

  const uploadFile = Effect.fn('llm.uploads.uploadFile')(function* (
    file: FileUpload,
  ) {
    const upload = yield* Effect.mapError(
      Schema.decodeUnknownEffect(FileUploadSchema)(file),
      (cause) => invalidRequest('The file to upload is invalid.', cause),
    );
    const digest = digestOf(upload);
    const nowMs = yield* Clock.currentTimeMillis;
    // Only the request is interruptible: once it answers, the id has one
    // owner at every instant: the cache, or this fiber after scope close.
    yield* Effect.uninterruptibleMask((restore) => {
      const known = uploads.get(digest);
      // An expired file is uploaded again; the provider drops the old one.
      if (
        released ||
        known === 'uploading' ||
        (known !== undefined && live(known, nowMs))
      )
        return Effect.void;
      uploads.set(digest, 'uploading');
      return Effect.gen(function* () {
        const uploaded = yield* restore(send(upload));
        if (!released) {
          uploads.set(digest, uploaded);
          return;
        }
        // The release that would have reported this id already finished, so
        // a delete refused or cut short is warned here, never dropped.
        const unreleased = (why: string) =>
          Effect.logWarning(
            `Uploaded file ${uploaded.fileId} could not be deleted after its binding was released; the provider expires it on its own (${why}).`,
          );
        yield* restore(remove(uploaded.fileId)).pipe(
          Effect.catchTag('ModelError', (error) => unreleased(error.message)),
          Effect.onInterrupt(() => unreleased('interrupted')),
        );
      }).pipe(
        // A claim no file replaced (the request failed or was cut) is
        // dropped, so the next uploader of these bytes tries again.
        Effect.ensuring(
          Effect.sync(() => {
            if (uploads.get(digest) === 'uploading') uploads.delete(digest);
          }),
        ),
      );
    });
  });

  yield* Effect.addFinalizer(
    Effect.fn('llm.uploads.release')(function* () {
      released = true;
      // A digest holds one file. Derive unique ids before clearing the
      // cache, since a provider may return the same id for different bytes.
      const pending = new Map<string, string>(
        [...uploads.values()].flatMap((entry) =>
          entry === 'uploading'
            ? []
            : [[entry.fileId, `no answer within ${RELEASE_DEADLINE}`]],
        ),
      );
      uploads.clear();
      yield* Effect.forEach(
        [...pending.keys()],
        (fileId) =>
          remove(fileId).pipe(
            Effect.match({
              onSuccess: () => {
                pending.delete(fileId);
              },
              onFailure: (error) => {
                pending.set(fileId, error.message);
              },
            }),
          ),
        { concurrency: 'unbounded', discard: true },
      ).pipe(
        // Scope finalizers are uninterruptible; the deadline must be able
        // to interrupt the deletes it bounds.
        Effect.interruptible,
        Effect.timeoutOrElse({
          duration: RELEASE_DEADLINE,
          orElse: () => Effect.void,
        }),
      );
      if (pending.size > 0)
        yield* Effect.logWarning(
          `Could not delete ${pending.size} uploaded file(s) when the ${provider.model} binding closed; the provider expires them on its own.`,
        ).pipe(
          Effect.annotateLogs({
            unreleased: [...pending].map(([fileId, reason]) => ({
              fileId,
              reason,
            })),
          }),
        );
    }),
  );
  return { fileIds, uploadFile };
});
