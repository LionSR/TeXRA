/**
 * The turn contract: the request, the protocol configurations the binding
 * builds, the prepared and resolved turn, its result and its events, and the
 * `Model` interface that executes one. Origins live in `protocol.ts`,
 * messages in `message.ts` and failures in `errors.ts`; the package's `.`
 * entry names what a caller reads from each.
 */
// Third-party imports
import { Effect, Schema, Stream, Struct, Tuple } from 'effect';

// Local imports - canonical protocol binding
import {
  BindingSchema,
  JsonObjectSchema,
  ModelOriginSchema,
  sameModelOrigin,
  TurnProtocolSchema,
  TurnUsageSchema,
  PositiveIntSchema,
} from './protocol.js';

// Local imports - canonical messages
import {
  ContentSchema,
  ContinuationSchema,
  GoogleContinuationSchema,
  MediaBase64Schema,
  PreparedHistorySchema,
  ReasoningEffortLevelSchema,
  ResponsesContinuationSchema,
  validateAssistantContent,
  type AssistantMessage,
} from './message.js';

// Local imports - canonical model errors
import {
  ModelError,
  RemoteOperationSchema,
  type RemoteOperation,
} from './errors.js';

/** One tool the model may call: its name, what it does and its JSON Schema
 *  parameters. */
export const ToolDefinitionSchema = Schema.Struct({
  name: Schema.NonEmptyString,
  description: Schema.String,
  parameters: JsonObjectSchema,
});
const ToolDefinitionsSchema = Schema.Array(ToolDefinitionSchema).check(
  Schema.makeFilter(
    (tools) => new Set(tools.map((tool) => tool.name)).size === tools.length,
    { message: 'Tool definitions must have distinct names.' },
  ),
);

const ToolChoiceSchema = Schema.Union([
  Schema.Literal('auto'),
  Schema.Struct({ name: Schema.NonEmptyString }),
]);
const ResponsesReasoningSchema = Schema.NullOr(
  Schema.Struct({
    effort: Schema.NullOr(ReasoningEffortLevelSchema),
    mode: Schema.NullOr(Schema.Literals(['pro', 'persistent'])),
    summary: Schema.NullOr(Schema.Literal('auto')),
  }),
);
const AnthropicThinkingSchema = Schema.Union([
  Schema.Struct({ mode: Schema.Literal('disabled') }),
  Schema.Struct({
    mode: Schema.Literal('adaptive'),
    display: Schema.Literal('summarized'),
  }),
  Schema.Struct({
    mode: Schema.Literal('enabled'),
    budgetTokens: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1024)),
    display: Schema.Literal('summarized'),
  }),
]);
const EffortSchema = Schema.NullOr(
  ReasoningEffortLevelSchema.pick(['low', 'medium', 'high', 'xhigh', 'max']),
);
const CacheSchema = Schema.Literals(['disabled', '5m']);

/** The protocol each provider's own usage report belongs to. */
const PROVIDER_USAGE_PROTOCOL = Object.freeze({
  anthropic: 'anthropic-messages',
  openai: 'openai-responses',
  xai: 'openai-responses',
} as const satisfies Record<
  NonNullable<(typeof TurnUsageSchema.Type)['providerUsage']>['kind'],
  typeof TurnProtocolSchema.Type
>);

/** The thinking levels Google's Interactions request takes: the effort
 *  vocabulary ({@link ReasoningEffortLevelSchema}) without `none` or `max`. */
export const ThinkingLevelSchema = ReasoningEffortLevelSchema.pick([
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
]);

/** Materialized input; no SDK value, credential, file path or storage reference. */
export const TurnRequestSchema = Schema.Struct({
  mode: Schema.optional(Schema.Literals(['foreground', 'background'])),
  system: Schema.optional(Schema.String),
  messages: PreparedHistorySchema,
  tools: Schema.optional(ToolDefinitionsSchema),
  toolChoice: Schema.optional(ToolChoiceSchema),
  /** This turn's output ceiling in place of the binding's; a route that
   *  takes no output limit ignores it. */
  maxOutputTokens: Schema.optional(PositiveIntSchema),
  continuation: Schema.optional(ContinuationSchema),
  /** Groups the requests that share a prefix (a run's), for a provider
   *  that routes its prompt cache by key. */
  cacheKey: Schema.optional(Schema.NonEmptyString),
});
/** A turn as the caller asks for it, before the binding's defaults apply. */
export type TurnRequest = typeof TurnRequestSchema.Type;

const GoogleControlsSchema = Schema.Struct({
  maxOutputTokens: PositiveIntSchema,
  store: Schema.Boolean,
  thinkingLevel: ThinkingLevelSchema,
  toolChoice: ToolChoiceSchema,
});
const ResponsesControlsSchema = Schema.Struct({
  maxOutputTokens: Schema.NullOr(PositiveIntSchema),
  temperature: Schema.NullOr(
    Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
  ),
  store: Schema.Boolean,
  toolChoice: ToolChoiceSchema,
  reasoning: ResponsesReasoningSchema,
  serviceTier: Schema.NullOr(Schema.Literal('fast')),
  promptCacheKey: Schema.optional(Schema.NonEmptyString),
});
// API version 2026-10-21 refuses sampling parameters on every model, and the
// current models refuse a forced tool, so neither is representable here.
const AnthropicControlsSchema = Schema.Struct({
  maxOutputTokens: PositiveIntSchema,
  toolChoice: Schema.Literal('auto'),
  thinking: AnthropicThinkingSchema,
  effort: EffortSchema,
  cache: CacheSchema,
});
type Binding = typeof BindingSchema.Type;

/**
 * A protocol binding and its defaults, as `bindModel` builds it. A null
 * default `temperature` or `maxOutputTokens` is a route that takes none.
 */
export type ModelConfiguration =
  | (Binding & {
      readonly protocol: 'google-interactions';
      readonly defaults: Omit<typeof GoogleControlsSchema.Type, 'toolChoice'>;
    })
  | (Binding & {
      readonly protocol: 'openai-responses';
      /** The route runs a turn in the background. */
      readonly background: boolean;
      /** The route takes input files; a document is refused locally otherwise. */
      readonly supportsDocumentInput: boolean;
      /** User messages may include inline audio recordings on this route. */
      readonly supportsAudioInput: boolean;
      readonly allowedReasoningEfforts: ReadonlyArray<
        typeof ReasoningEffortLevelSchema.Type
      >;
      /**
       * A chained request carries no `instructions`: the route reuses the
       * stored response's own and refuses both together (xAI). The prefix
       * fingerprint already pins the system prompt a continuation covers.
       */
      readonly continuationInheritsInstructions: boolean;
      /** The route takes `tool_choice` naming one function, not only `auto`. */
      readonly supportsForcedToolChoice: boolean;
      /**
       * `openai` sends OpenAI's full request surface; `chatgpt` sends it with
       * function tools inside its `toolNamespace` (the bind's client id);
       * `compatible` omits what the vendor Responses endpoints do not take:
       * the encrypted-reasoning `include`, `strict` on tools, and a `store`
       * that is only the default.
       */
      readonly requestDialect:
        | {
            readonly kind: 'openai';
            /** Changes a conversation can carry in configuration_update items. */
            readonly reasoningUpdates?: 'effort' | 'persistent';
          }
        | { readonly kind: 'compatible' }
        | { readonly kind: 'chatgpt'; readonly toolNamespace: string };
      readonly defaults: Omit<
        typeof ResponsesControlsSchema.Type,
        'toolChoice' | 'promptCacheKey'
      >;
    })
  | (Binding & {
      readonly protocol: 'anthropic-messages';
      /** The model takes mid-conversation `role: "system"` messages. */
      readonly supportsSystemMessages: boolean;
      readonly defaults: Omit<
        typeof AnthropicControlsSchema.Type,
        'toolChoice'
      >;
    });

/**
 * Whether a configuration takes background work: a Responses route that
 * runs it, and Google, which retrieves a background result through
 * server-side state. The one answer: a protocol model carries its
 * `background` member exactly when this holds, and a turn runs in the
 * background exactly when its bound model carries it.
 */
export function backgroundCapable(configuration: ModelConfiguration): boolean {
  switch (configuration.protocol) {
    case 'openai-responses':
      return configuration.background;
    case 'google-interactions':
      return configuration.defaults.store;
    case 'anthropic-messages':
      return false;
  }
}

/** One protocol's configuration. */
export type ConfigurationOf<P extends ModelConfiguration['protocol']> = Extract<
  ModelConfiguration,
  { protocol: P }
>;
export type GoogleInteractionsConfiguration =
  ConfigurationOf<'google-interactions'>;
export type OpenAIResponsesConfiguration = ConfigurationOf<'openai-responses'>;
export type AnthropicMessagesConfiguration =
  ConfigurationOf<'anthropic-messages'>;
const ForegroundSchema = ModelOriginSchema.mapFields(
  Struct.assign({ mode: Schema.Literal('foreground') }),
);
const ResponsesPreparedSchema = ForegroundSchema.mapFields(
  Struct.assign({
    protocol: Schema.Literal('openai-responses'),
    controls: ResponsesControlsSchema,
    continuation: Schema.optional(ResponsesContinuationSchema),
  }),
);
const GooglePreparedSchema = ForegroundSchema.mapFields(
  Struct.assign({
    protocol: Schema.Literal('google-interactions'),
    controls: GoogleControlsSchema,
    continuation: Schema.optional(GoogleContinuationSchema),
  }),
);
const ForegroundControlsSchema = Schema.Union([
  GooglePreparedSchema,
  ResponsesPreparedSchema,
  ForegroundSchema.mapFields(
    Struct.assign({
      protocol: Schema.Literal('anthropic-messages'),
      controls: AnthropicControlsSchema,
    }),
  ),
]);
const BackgroundControlsSchema = Schema.Union([
  ResponsesPreparedSchema.mapFields(
    Struct.assign({ mode: Schema.Literal('background') }),
  ),
  GooglePreparedSchema.mapFields(
    Struct.assign({ mode: Schema.Literal('background') }),
  ),
]);
/** Only the fields a binding resolves. The request has already validated
 *  the history and its tools. */
export const TurnControlsSchema = Schema.Union([
  ForegroundControlsSchema,
  BackgroundControlsSchema,
]);
const withInput = Tuple.map(
  Schema.fieldsAssign({
    system: TurnRequestSchema.fields.system,
    messages: TurnRequestSchema.fields.messages,
    tools: ToolDefinitionsSchema,
  }),
);
/** Prepared semantic input; execution never reapplies current defaults. */
export const ResolvedTurnSchema = Schema.Union([
  ForegroundControlsSchema.mapMembers(withInput),
  BackgroundControlsSchema.mapMembers(withInput),
]);
/** A prepared turn: the request with the binding's controls fixed. */
export type ResolvedTurn = typeof ResolvedTurnSchema.Type;

const IdentitySchema = Schema.Struct({
  providerResponseId: Schema.NonEmptyString,
  requestedOrigin: ModelOriginSchema,
  returnedModel: Schema.NullOr(Schema.NonEmptyString),
});

/** A completed provider turn, not a completed agent execution. */
export const TurnResultSchema = Schema.Struct({
  ...IdentitySchema.fields,
  /** Null for a stateless Google response with no retrievable ID. */
  providerResponseId: Schema.NullOr(IdentitySchema.fields.providerResponseId),
  content: ContentSchema,
  finishReason: Schema.Literals([
    'stop',
    'length',
    'content-filter',
    'tool-calls',
    'refusal',
  ]),
  /** Unknown counts remain unknown, including within a partial receipt. */
  usage: Schema.NullOr(TurnUsageSchema),
  continuation: Schema.optional(ContinuationSchema),
}).check(
  Schema.makeFilter((result) => {
    const issues = validateAssistantContent(
      result.requestedOrigin,
      result.content,
    );
    const usageKind = result.usage?.providerUsage?.kind;
    if (
      (result.providerResponseId === null &&
        (result.requestedOrigin.protocol !== 'google-interactions' ||
          result.continuation !== undefined)) ||
      (usageKind != null &&
        result.requestedOrigin.protocol !== PROVIDER_USAGE_PROTOCOL[usageKind])
    ) {
      issues.push(
        'Provider identity and evidence require their original protocol and outcome.',
      );
    }
    if (
      result.finishReason !== 'length' &&
      result.finishReason !== 'content-filter' &&
      result.content.some(
        (part) =>
          part.evidence != null &&
          'status' in part.evidence &&
          part.evidence.status === 'incomplete',
      )
    ) {
      issues.push({
        path: ['content'],
        issue: 'Incomplete provider items require an incomplete turn outcome.',
      });
    }
    if (
      result.continuation &&
      !sameModelOrigin(result.requestedOrigin, result.continuation.origin)
    ) {
      issues.push({
        path: ['continuation'],
        issue: 'Continuation belongs to another model origin.',
      });
    }
    return issues;
  }),
);
/** A completed provider turn: its content, finish reason and usage. */
export type TurnResult = typeof TurnResultSchema.Type;

/** The assistant message a completed turn contributes to canonical history. */
export function assistantMessageFromResult(
  result: TurnResult,
): AssistantMessage {
  return {
    role: 'assistant',
    origin: result.requestedOrigin,
    content: result.content,
  };
}

// Identity evidence is neither background acceptance nor cancellation.
const IdentifiedEventSchema = IdentitySchema.mapFields(
  Struct.assign({ kind: Schema.Literal('identified') }),
);
const DeltaEventSchema = Schema.Struct({
  kind: Schema.Literal('delta'),
  part: Schema.Literals(['text', 'refusal', 'reasoning']),
  text: Schema.String,
});
const CompletedEventSchema = Schema.Struct({
  kind: Schema.Literal('completed'),
  result: TurnResultSchema,
});
/** A streamed turn's event as data. */
const TurnEventSchema = Schema.Union([
  IdentifiedEventSchema,
  DeltaEventSchema,
  CompletedEventSchema,
]);
/** A streamed turn's event: its identity, a text delta, or the result. */
export type TurnEvent = typeof TurnEventSchema.Type;

/** A submission's answer: the accepted operation, or the finished turn. */
export const BackgroundSubmissionSchema = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('accepted'),
    operation: RemoteOperationSchema,
  }),
  CompletedEventSchema,
]);
/** {@link BackgroundSubmissionSchema}'s value. */
export type BackgroundSubmission = typeof BackgroundSubmissionSchema.Type;
/** The bytes an upload takes. */
export const FileUploadSchema = Schema.Struct({
  mimeType: Schema.NonEmptyString,
  filename: Schema.NonEmptyString,
  base64: MediaBase64Schema,
});
/** {@link FileUploadSchema}'s value. */
export type FileUpload = typeof FileUploadSchema.Type;

/**
 * The lifetime every upload asks its provider for, in seconds: one day, long
 * enough for a typical run and inside both files endpoints' accepted range
 * (OpenAI `expires_after.seconds` 3600-2592000, Anthropic
 * `expires_in_seconds` 3600-7776000, per the pinned SDK typings). Without it
 * OpenAI keeps a non-batch file until deleted. A binding deletes its uploads
 * when its scope closes; this bound clears what a crashed process left.
 */
export const FILE_UPLOAD_LIFETIME_SECONDS = 86_400;

/** A configured executable value; it owns neither conversation nor retry policy. */
export interface Model {
  prepareTurn(request: TurnRequest): Effect.Effect<ResolvedTurn, ModelError>;
  streamTurn(
    turn: Extract<ResolvedTurn, { mode: 'foreground' }>,
  ): Stream.Stream<TurnEvent, ModelError>;
  /**
   * Upload a document's bytes so later turns on this same model can send the
   * provider's file id in their place. The id lives only in this model's
   * memory, keyed by a digest of the bytes; nothing durable ever holds it,
   * so a new binding (a resumed run, a rebind, another model) starts empty
   * and sends bytes. Present only where the binding serves a files endpoint.
   */
  uploadFile?(file: FileUpload): Effect.Effect<void, ModelError>;
  readonly background?: {
    submit(
      turn: Extract<ResolvedTurn, { mode: 'background' }>,
    ): Effect.Effect<BackgroundSubmission, ModelError>;
    /**
     * Observe remote work against the exact turn recorded at submission.
     * Its completion anchors to that turn's history; the operation handle
     * deliberately carries no duplicate transcript. A polled operation
     * reports only its identity and its completion; a streamed one also
     * reports deltas. `deadlineAtMs` is the absolute deadline accepted with
     * the submission: reconnecting does not replenish it.
     */
    observe(
      turn: Extract<ResolvedTurn, { mode: 'background' }>,
      operation: RemoteOperation,
      deadlineAtMs: number,
    ): Stream.Stream<TurnEvent, ModelError>;
    /** Cancel the work; fails unless the provider confirms it stopped. */
    cancel(operation: RemoteOperation): Effect.Effect<void, ModelError>;
  };
}

/** A foreground turn's completed result: assembled from `streamTurn`'s events. */
export const completedTurn = Effect.fn('llm.completedTurn')(function* (
  events: Stream.Stream<TurnEvent, ModelError>,
) {
  const result = yield* Stream.runFold(
    events,
    (): TurnResult | null => null,
    (current, event) => (event.kind === 'completed' ? event.result : current),
  );
  if (result === null)
    return yield* new ModelError({
      kind: 'provider-rejection',
      message: 'The model stream produced no completed result.',
    });
  return result;
});
