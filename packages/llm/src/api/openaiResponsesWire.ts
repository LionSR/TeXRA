/**
 * The OpenAI Responses API as it arrives on the wire: the response snapshot
 * and its output items, the event envelopes a stream carries them in, and
 * the frames of the WebSocket transport. The socket frames are wire shapes
 * too: the same Responses events travel inside them, with an envelope that
 * names the lane and an error frame that carries no HTTP status.
 * `openaiResponsesCodec.ts` decodes these into canonical parts. The Files
 * API's create response is here too: `decodeUploadedFile` reads it.
 */
import { Effect, Schema, SchemaGetter, Struct } from 'effect';
import type OpenAI from 'openai';

import { ResponsesTimingSchema } from '../message.js';
import { CountSchema } from '../protocol.js';
import { uploadedFileSchema } from './uploadCache.js';

// Each literal list below is checked against the SDK's own type, so an
// SDK rename fails the typecheck; the schemas stay looser where other
// vendors answer on this protocol.
const ItemStatusSchema = Schema.Literals([
  'in_progress',
  'completed',
  'incomplete',
] as const satisfies readonly OpenAI.Responses.ResponseOutputMessage['status'][]);
const ReasoningTextSchema = Schema.Struct({
  type: Schema.Literal('reasoning_text'),
  text: Schema.String,
});
const OutputItemSchema = Schema.Union([
  ResponsesTimingSchema,
  Schema.Struct({
    type: Schema.Literal('message'),
    id: Schema.NonEmptyString,
    role: Schema.Literal('assistant'),
    status: ItemStatusSchema,
    phase: Schema.optional(
      Schema.NullOr(
        Schema.Literals([
          'commentary',
          'final_answer',
        ] as const satisfies readonly NonNullable<
          OpenAI.Responses.ResponseOutputMessage['phase']
        >[]),
      ),
    ),
    content: Schema.Array(
      Schema.Union([
        Schema.Struct({
          type: Schema.Literal('output_text'),
          text: Schema.String,
          // Unsupported annotations/log probabilities cannot disappear in
          // conversion; Zhipu omits the empty annotation list.
          annotations: Schema.optional(Schema.Array(Schema.Never)),
          logprobs: Schema.optional(Schema.NullOr(Schema.Array(Schema.Never))),
        }),
        Schema.Struct({
          type: Schema.Literal('refusal'),
          refusal: Schema.String,
        }),
      ]),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal('reasoning'),
    id: Schema.NonEmptyString,
    status: Schema.optional(ItemStatusSchema),
    encrypted_content: Schema.optional(Schema.NullOr(Schema.String)),
    // Zhipu reports no summary and one reasoning-text object, not a list.
    summary: Schema.Array(
      Schema.Struct({
        type: Schema.Literal('summary_text'),
        text: Schema.String,
      }),
    ).pipe(Schema.withDecodingDefaultType(Effect.succeed([]))),
    content: Schema.optional(
      Schema.Union([
        Schema.Array(ReasoningTextSchema),
        ReasoningTextSchema.pipe(
          Schema.decodeTo(Schema.Array(ReasoningTextSchema), {
            decode: SchemaGetter.transform((part) => [part]),
            encode: SchemaGetter.forbidden(() => 'decode-only'),
          }),
        ),
      ]),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal('function_call'),
    id: Schema.optional(Schema.NonEmptyString),
    status: Schema.optional(ItemStatusSchema),
    call_id: Schema.NonEmptyString,
    name: Schema.NonEmptyString,
    arguments: Schema.String,
  }),
]);
/** One decoded output item. */
export type OutputItem = typeof OutputItemSchema.Type;

/** One Responses usage receipt, as OpenAI and xAI report it. */
const ResponsesUsageSchema = Schema.Struct({
  input_tokens: CountSchema,
  output_tokens: CountSchema,
  // Zhipu reports no total.
  total_tokens: Schema.optional(CountSchema),
  input_tokens_details: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        cached_tokens: Schema.optional(Schema.NullOr(CountSchema)),
        cache_write_tokens: Schema.optional(Schema.NullOr(CountSchema)),
        // The writes by the cache lifetime requested; what each lifetime
        // costs is the catalog's (llm-zoo `cacheWriteFactors`).
        cache_write_tokens_details: Schema.optional(
          Schema.NullOr(
            Schema.Struct({
              ttl_30m_tokens: CountSchema,
              ttl_12h_tokens: CountSchema,
            }),
          ),
        ),
      }),
    ),
  ),
  output_tokens_details: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        reasoning_tokens: Schema.optional(Schema.NullOr(CountSchema)),
      }),
    ),
  ),
  // xAI's final cost; only its receipts carry the key, and its
  // `output_tokens` exclude the reasoning tokens it bills on top.
  cost_in_usd_ticks: Schema.optional(Schema.NullOr(CountSchema)),
});

/** Validate output after the terminal status and usage. Even a response
 * whose content cannot be dispatched can report a charge. */
export const ResponseOutputSchema = Schema.Array(OutputItemSchema);
const ResponseSchema = Schema.Struct({
  id: Schema.NonEmptyString,
  object: Schema.Literal('response'),
  model: Schema.NonEmptyString,
  status: Schema.Literals([
    'queued',
    'in_progress',
    'completed',
    'failed',
    'cancelled',
    'incomplete',
  ] as const satisfies readonly OpenAI.Responses.ResponseStatus[]),
  output: Schema.Unknown,
  usage: Schema.optional(Schema.NullOr(ResponsesUsageSchema)),
  error: Schema.optional(
    Schema.NullOr(
      Schema.Struct({ code: Schema.String, message: Schema.String }),
    ),
  ),
  incomplete_details: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        reason: Schema.Literals([
          'max_output_tokens',
          'content_filter',
          'reasoning_deadline_exceeded',
        ] as const satisfies readonly NonNullable<
          OpenAI.Responses.Response.IncompleteDetails['reason']
        >[]),
      }),
    ),
  ),
});
/** One decoded response snapshot. */
export type ResponseValue = typeof ResponseSchema.Type;

/** What every streamed event carries: its type and sequence number. */
export const EventSchema = Schema.Struct({
  type: Schema.String,
  sequence_number: CountSchema,
});
/** A response snapshot may also arrive alone on a background submission. */
export const ResponseEventSchema = EventSchema.mapFields(
  Struct.assign({
    response: ResponseSchema,
  }),
);
/** A running response, also replayed at the start of a retrieval. */
export const ResponseReceiptSchema = EventSchema.mapFields(
  Struct.assign({
    response: ResponseSchema.mapFields(Struct.pick(['id', 'object', 'status'])),
  }),
);
/** One output item after the event header. */
export const ItemEventSchema = Schema.Struct({
  output_index: CountSchema,
  item: OutputItemSchema,
});
/** One text delta after the event header. */
export const DeltaEventSchema = Schema.Struct({
  item_id: Schema.NonEmptyString,
  output_index: CountSchema,
  summary_index: Schema.optional(CountSchema),
  delta: Schema.String,
  logprobs: Schema.optional(Schema.NullOr(Schema.Array(Schema.Never))),
});

/** What every socket frame carries: its event type and lane. */
// An error event in the stream's own sequence, with no HTTP status.
const SequencedWebSocketErrorSchema = Schema.Struct({
  type: Schema.Literal('error'),
  sequence_number: CountSchema,
  code: Schema.NullOr(Schema.String),
  message: Schema.String,
  param: Schema.NullOr(Schema.String),
});
/** An error frame, with or without an HTTP status, read as one shape. */
export const WebSocketErrorSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('error'),
    status: Schema.optional(Schema.Int),
    error: Schema.Struct({
      type: Schema.String,
      code: Schema.NullOr(Schema.String),
      message: Schema.String,
      param: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  }),
  SequencedWebSocketErrorSchema.pipe(
    Schema.decodeTo(
      Schema.Struct({
        error: SequencedWebSocketErrorSchema,
        status: Schema.Undefined,
      }),
      {
        decode: SchemaGetter.transform((error) => ({
          error,
          status: undefined,
        })),
        encode: SchemaGetter.transform(({ error }) => error),
      },
    ),
  ),
]);

/** Reads a Files API create response into the upload cache's canonical form;
 *  OpenAI states the expiry as whole non-negative Unix seconds. */
export const decodeUploadedFile = Schema.decodeUnknownResult(
  uploadedFileSchema(CountSchema, (seconds) => seconds * 1000),
);
