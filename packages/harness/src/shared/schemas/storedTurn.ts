/**
 * The stored shape of a model turn and of canonical history, owned by
 * storage rather than by `@texra-ai/llm`. A provider SDK or enum
 * change in the package is then no stored format change.
 *
 * What the runtime branches on is strict here: content part kinds and their
 * text or arguments, call identities, the finish reason, token counts, the
 * origin and the provider's response id. What only a provider adapter reads
 * back (finish, refusal and usage evidence, part signatures, encrypted
 * reasoning, continuations) is
 * {@link ProviderEvidenceSchema}: bytes this store keeps and never interprets.
 * The package parses them when it replays to its own protocol, and refuses
 * another protocol's evidence there. `RunHistory` converts between these
 * shapes and the package's.
 */
import { Schema } from 'effect';

import { Sha256Schema } from './identifiers';
import { NonNegativeIntSchema, PositiveIntSchema } from './nonNegativeInt';

/** Provider bytes, kept verbatim and never interpreted by storage. */
const ProviderEvidenceSchema = Schema.Struct({
  kind: Schema.NonEmptyString,
  data: Schema.Record(Schema.String, Schema.Json),
});

/** The wire surface recorded by a turn or usage fact. Its identity outlives
 *  the installed adapters; the execution boundary validates support. */
const StoredProtocolSchema = Schema.NonEmptyString;

/** The selected binding: protocol, deployment and model, never a secret. */
export const StoredOriginSchema = Schema.Struct({
  protocol: StoredProtocolSchema,
  requestedModel: Schema.NonEmptyString,
  deployment: Schema.Struct({
    endpoint: Schema.NonEmptyString,
    credentialScope: Schema.NonEmptyString,
  }),
  codecVersion: PositiveIntSchema,
});

const TextPartSchema = Schema.Struct({
  kind: Schema.Literal('text'),
  text: Schema.String,
});
/**
 * A media part as history holds it: its bytes by address, never inline.
 * `digest` is the session store's blob address of the part's base64 text
 * (see `DraftBlob`). Only the invocation resolves it, right before the
 * provider call (`agent/runtime/providerMessages.ts`).
 */
const MediaAddress = {
  mimeType: Schema.NonEmptyString,
  digest: Sha256Schema,
};
/** Media a message attached, as a follow-up and its transcript row name
 *  it: the file name it was attached under, and its bytes by address, as
 *  a media part holds them, so the rows never point at a file that may be
 *  gone. */
export const StoredMediaSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  /** The text that identifies this attachment in the message, when the
   *  author placed a reference there. The filename need not appear. */
  reference: Schema.optional(Schema.NonEmptyString),
  ...MediaAddress,
});
/** One attached media item by address ({@link StoredMediaSchema}). */
export type StoredMedia = typeof StoredMediaSchema.Type;
const StoredInputPartSchema = Schema.Union([
  TextPartSchema,
  ...Schema.Literals(['image', 'audio', 'video', 'document']).members.map(
    (kind) => Schema.Struct({ kind, ...MediaAddress }),
  ),
]);
/** One part of a stored user or tool-result message. */
export type StoredInputPart = typeof StoredInputPartSchema.Type;
/** A media part: its bytes by address. */
export type StoredMediaPart = Exclude<StoredInputPart, { kind: 'text' }>;

const StoredContentSchema = Schema.Array(
  Schema.Union([
    Schema.Struct({
      kind: Schema.Literal('message'),
      content: Schema.Array(
        Schema.Struct({
          kind: Schema.Literals(['text', 'refusal']),
          text: Schema.String,
        }),
      ),
      evidence: Schema.optional(ProviderEvidenceSchema),
    }),
    Schema.Struct({
      kind: Schema.Literal('reasoning'),
      summary: Schema.Array(TextPartSchema),
      content: Schema.optional(Schema.Array(TextPartSchema)),
      evidence: Schema.NullOr(ProviderEvidenceSchema),
    }),
    Schema.Struct({
      kind: Schema.Literal('local-call'),
      providerCallId: Schema.NonEmptyString,
      name: Schema.NonEmptyString,
      /** The provider's exact returned bytes, never a parse of them. */
      argumentsText: Schema.String,
      evidence: Schema.optional(ProviderEvidenceSchema),
    }),
  ]),
);

const TokenCount = Schema.NullOr(NonNegativeIntSchema);

/** One completed provider turn. */
export const StoredTurnSchema = Schema.Struct({
  providerResponseId: Schema.NullOr(Schema.NonEmptyString),
  requestedOrigin: StoredOriginSchema,
  returnedModel: Schema.NullOr(Schema.NonEmptyString),
  content: StoredContentSchema,
  finishReason: Schema.Literals([
    'stop',
    'length',
    'content-filter',
    'tool-calls',
    'refusal',
  ]),
  usage: Schema.NullOr(
    Schema.Struct({
      inputTokens: TokenCount,
      outputTokens: TokenCount,
      totalTokens: TokenCount,
      cachedInputTokens: TokenCount,
      cacheWriteTokens: TokenCount,
      reasoningTokens: TokenCount,
      toolUsePromptTokens: TokenCount,
      providerUsage: Schema.optional(ProviderEvidenceSchema),
    }),
  ),
  continuation: Schema.optional(ProviderEvidenceSchema),
});

/** One entry of canonical history. */
export const StoredMessageSchema = Schema.Union([
  Schema.Struct({
    role: Schema.Literal('user'),
    content: Schema.Array(StoredInputPartSchema).check(Schema.isMinLength(1)),
    /** What a message the run wrote in place of part of its view stands
     *  for: a compaction's `summary` or the agent's own `replacement`
     *  (`context.edit`). Absent on every other user message. The run reads
     *  it; the provider is sent only the content. */
    kind: Schema.optionalKey(Schema.Literals(['summary', 'replacement'])),
  }),
  Schema.Struct({
    role: Schema.Literal('assistant'),
    /** `null`: no model produced it (a call the application handed down). */
    origin: Schema.NullOr(StoredOriginSchema),
    content: StoredContentSchema,
  }),
  Schema.Struct({
    role: Schema.Literal('tool'),
    results: Schema.Array(
      Schema.Struct({
        callOrdinal: NonNegativeIntSchema,
        status: Schema.Literals(['success', 'error']),
        content: Schema.Array(StoredInputPartSchema),
      }),
    ).check(Schema.isMinLength(1)),
  }),
  /** A context update the run appended mid-conversation. */
  Schema.Struct({
    role: Schema.Literal('system'),
    text: Schema.NonEmptyString,
  }),
]);
/** One entry of canonical history, as a committed row holds it. */
export type StoredMessage = typeof StoredMessageSchema.Type;

/** Accepted remote work: the binding that accepted it, and its identity. */
export const StoredOperationSchema = Schema.Struct({
  origin: StoredOriginSchema,
  providerResponseId: Schema.NonEmptyString,
});
