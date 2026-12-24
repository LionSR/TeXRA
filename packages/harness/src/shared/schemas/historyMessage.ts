/**
 * One entry of a run's history as its rows hold it. The turns a model
 * produced are `@texra-ai/llm`'s own values, provider state included: the
 * package reads that state back, and a change to its stored shape raises
 * the version of the rows that hold it (`rowVersions.ts`). What the store
 * adds is here: media by address, and what a message written over part of
 * the view stands for.
 */
import { Schema } from 'effect';
import { AssistantMessageSchema } from '@texra-ai/llm';

import { Sha256Schema } from './identifiers';
import { NonNegativeIntSchema } from './nonNegativeInt';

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

export const HistoryMessageSchema = Schema.Union([
  Schema.Struct({
    role: Schema.Literal('user'),
    content: Schema.Array(StoredInputPartSchema).check(Schema.isMinLength(1)),
    /** What a message the run wrote in place of part of its view stands
     *  for: a compaction's `summary` or the agent's own `replacement`
     *  (`context.edit`). Absent on every other user message. The run reads
     *  it; the provider is sent only the content. */
    kind: Schema.optionalKey(Schema.Literals(['summary', 'replacement'])),
  }),
  AssistantMessageSchema,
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
/** One entry of a run's history: its media parts are blob addresses, which
 *  an invocation resolves right before the provider call
 *  (`agent/runtime/providerMessages.ts`). */
export type HistoryMessage = typeof HistoryMessageSchema.Type;
