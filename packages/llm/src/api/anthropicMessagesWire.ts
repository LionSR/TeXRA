/**
 * The Anthropic Messages API as it arrives on the wire: the streamed events,
 * their content blocks, the usage and the stop facts. `anthropicMessages.ts`
 * decodes these into canonical parts.
 */
// Third-party imports
import { Schema, Struct } from 'effect';
import type {
  CacheCreation,
  OutputTokensDetails,
  StopReason,
  Usage,
} from '@anthropic-ai/sdk/resources/messages';

// Local imports
import { CountSchema, JsonObjectSchema } from '../protocol.js';

/** A count the API may leave out or send as null. */
const ReportedCountSchema = Schema.optional(Schema.NullOr(CountSchema));
/** A response's token counts, each reported, omitted or null. */
export const UsageSchema = Schema.Struct({
  input_tokens: ReportedCountSchema,
  output_tokens: ReportedCountSchema,
  cache_creation_input_tokens: ReportedCountSchema,
  cache_read_input_tokens: ReportedCountSchema,
  cache_creation: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        ephemeral_5m_input_tokens: ReportedCountSchema,
        ephemeral_1h_input_tokens: ReportedCountSchema,
      }),
    ),
  ),
  output_tokens_details: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        thinking_tokens: ReportedCountSchema,
      }),
    ),
  ),
});
/** Why a response ended. The refusal detail and the container are only
 *  checked absent on the opening message: no reader takes their contents,
 *  so a new refusal category does not fail the stream. */
export const StopSchema = Schema.Struct({
  stop_reason: Schema.optional(
    Schema.NullOr(
      Schema.Literals([
        'end_turn',
        'max_tokens',
        'tool_use',
        'pause_turn',
        'refusal',
        'model_context_window_exceeded',
      ]),
    ),
  ),
  stop_details: Schema.optional(Schema.Unknown),
  container: Schema.optional(Schema.Unknown),
});
/** One content block of a response. */
export const BlockSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('text'),
    text: Schema.String,
    citations: Schema.optional(Schema.NullOr(Schema.Array(Schema.Unknown))),
  }),
  Schema.Struct({
    type: Schema.Literal('thinking'),
    thinking: Schema.String,
    signature: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal('redacted_thinking'),
    data: Schema.String,
  }),
  Schema.Struct({
    type: Schema.Literal('tool_use'),
    id: Schema.NonEmptyString,
    name: Schema.NonEmptyString,
    input: JsonObjectSchema,
    caller: Schema.optional(Schema.Struct({ type: Schema.Literal('direct') })),
    toolset_name: Schema.optional(Schema.NullOr(Schema.String)),
  }),
]);
// The SDK parses SSE JSON but does not validate its supported event/block fields.
/** One event of a streamed `messages.create` response, tagged by its `type`. */
export const EventSchema = Schema.Union([
  Schema.Struct({
    type: Schema.Literal('message_start'),
    message: StopSchema.mapFields(
      Struct.assign({
        id: Schema.NonEmptyString,
        model: Schema.NonEmptyString,
        type: Schema.Literal('message'),
        role: Schema.Literal('assistant'),
        content: Schema.Array(Schema.Unknown).check(Schema.isMaxLength(0)),
        usage: UsageSchema,
        // What the API changed in the request before the model read it.
        // Open strings: later checks add values, and none fails a turn.
        input_transformations: Schema.optional(
          Schema.NullOr(
            Schema.Array(
              Schema.Struct({
                type: Schema.String,
                reason: Schema.optional(Schema.String),
              }),
            ),
          ),
        ),
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal('message_delta'),
    delta: StopSchema,
    usage: UsageSchema,
  }),
  Schema.Struct({ type: Schema.Literal('message_stop') }),
  Schema.Struct({
    type: Schema.Literal('content_block_start'),
    index: CountSchema,
    content_block: BlockSchema,
  }),
  Schema.Struct({
    type: Schema.Literal('content_block_delta'),
    index: CountSchema,
    delta: Schema.Union([
      Schema.Struct({
        type: Schema.Literal('text_delta'),
        text: Schema.String,
      }),
      Schema.Struct({
        type: Schema.Literal('thinking_delta'),
        thinking: Schema.String,
      }),
      Schema.Struct({
        type: Schema.Literal('signature_delta'),
        signature: Schema.String,
      }),
      Schema.Struct({
        type: Schema.Literal('input_json_delta'),
        partial_json: Schema.String,
      }),
    ]),
  }),
  Schema.Struct({
    type: Schema.Literal('content_block_stop'),
    index: CountSchema,
  }),
]).pipe(Schema.toTaggedUnion('type'));

type AssertNever<T extends never> = T;
type WireStopReason = NonNullable<typeof StopSchema.Type.stop_reason>;
type WireUsage = typeof UsageSchema.Type;

/**
 * The SDK's types pin these runtime lists, so an SDK upgrade that renames,
 * adds or drops one fails the typecheck here. The schemas stay: the SDK
 * types the stream but validates none of it. Two stop reasons are left out
 * because no request can cause them: `stop_sequence` (none sends
 * `stop_sequences`) and `schema_enforcement_failed` (none sends a strict tool
 * or an output format). Either would fail the turn before a tool runs.
 */
type _WireMatchesSdk = AssertNever<
  | Exclude<WireStopReason, StopReason>
  | Exclude<
      StopReason,
      WireStopReason | 'stop_sequence' | 'schema_enforcement_failed'
    >
  | Exclude<keyof WireUsage, keyof Usage>
  | Exclude<keyof NonNullable<WireUsage['cache_creation']>, keyof CacheCreation>
  | Exclude<
      keyof NonNullable<WireUsage['output_tokens_details']>,
      keyof OutputTokensDetails
    >
>;
