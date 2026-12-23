// Third-party imports
import { Effect, Schema, Stream } from 'effect';
import OpenAI from 'openai';

// Local imports - canonical model contract
import {
  fillModelError,
  isRetryableStatus,
  ModelError,
  sdkHttpFailure,
  sdkModelError,
  type RemoteOperation,
  invalidRequest,
  persistentDeadlineExpired,
} from '../errors.js';
import {
  decodeWireOrFail,
  rejectionUsage,
  sdkStream,
  unsupportedStreamEvent,
  wireFail as fail,
} from './transport.js';
import {
  DeltaEventSchema,
  EventSchema,
  ItemEventSchema,
  ResponseEventSchema,
  ResponseOutputSchema,
  ResponseReceiptSchema,
  type OutputItem,
  type ResponseValue,
} from './openaiResponsesWire.js';
import { assembleTurn, type AssemblyOptions } from './assembleTurn.js';
import { statusOfErrorCode } from './failureReply.js';
import type { FileIdFor } from './uploadCache.js';
import type { TurnEvent, TurnResult } from '../turn.js';
import { mediaTypeOf, takesImageInput } from '../protocol.js';
import {
  finishes,
  type InputPart,
  type Part,
  type PartEvent,
} from './parts.js';

type Append = Extract<PartEvent, { kind: 'append' }>;

/** Classifies a failure of the OpenAI SDK. */
export function openaiFailure(cause: unknown): ModelError {
  const http = sdkHttpFailure(
    cause,
    OpenAI.APIError,
    OpenAI.APIConnectionError,
  );
  return sdkModelError(
    cause,
    http && {
      ...http,
      // xAI answers a rejected key with HTTP 400 and a string in `error`.
      credentialRejected:
        cause instanceof OpenAI.BadRequestError &&
        typeof cause.error === 'string' &&
        cause.error.startsWith('Incorrect API key provided.'),
    },
    'The model transport failed.',
  );
}

// The codec is the lowest module of this split: the input lowering, the
// request surface and the entry all name the response origin, so it lives
// with the schemas that produce it.
export type ResponseOrigin = RemoteOperation['origin'] & {
  readonly protocol: 'openai-responses';
};

/**
 * An item in canonical shape. An item still in progress opens a part whose
 * identity is final and whose content is not; it is never a result.
 */
const itemPart = (item: OutputItem): Part => {
  const rawStatus = 'status' in item ? item.status : undefined;
  const status = rawStatus === 'in_progress' ? 'incomplete' : rawStatus;
  switch (item.type) {
    case 'message':
      return {
        kind: 'message',
        content: item.content.map((part) =>
          part.type === 'output_text'
            ? { kind: 'text', text: part.text }
            : { kind: 'refusal', text: part.refusal },
        ),
        evidence: {
          kind: 'openai-responses-message',
          itemId: item.id,
          status: status ?? 'completed',
          ...(item.phase !== undefined ? { phase: item.phase } : {}),
        },
      };
    case 'reasoning_deadline':
    case 'current_time_reminder':
    case 'clock_call':
    case 'clock_call_output':
      return {
        kind: 'reasoning',
        summary: [],
        evidence: { kind: 'openai-responses-timing', item },
      };
    case 'reasoning':
      return {
        kind: 'reasoning',
        summary: item.summary.map((part) => ({
          kind: 'text',
          text: part.text,
        })),
        ...(item.content && {
          content: item.content.map(({ text }) => ({ kind: 'text', text })),
        }),
        evidence: {
          kind: 'openai-responses-reasoning',
          itemId: item.id,
          ...(status !== undefined ? { status } : {}),
          ...(item.encrypted_content !== undefined
            ? { encryptedContent: item.encrypted_content }
            : {}),
        },
      };
    case 'function_call':
      return {
        kind: 'local-call',
        providerCallId: item.call_id,
        name: item.name,
        argumentsText: item.arguments,
        evidence: {
          kind: 'openai-responses-function-call',
          ...(item.id !== undefined ? { itemId: item.id } : {}),
          ...(item.status === 'completed' ? { status: item.status } : {}),
        },
      };
  }
};

/**
 * The canonical usage of one receipt. A receipt carrying xAI's cost keeps it
 * as `xai` provider evidence, and one splitting its cache writes by lifetime
 * keeps the split as `openai` evidence. OpenAI counts reasoning inside the
 * output and xAI may count it beside; what the total adds up to says which.
 */
function responsesUsage(
  usage: NonNullable<ResponseValue['usage']>,
): NonNullable<TurnResult['usage']> {
  const writes = usage.input_tokens_details?.cache_write_tokens_details;
  const reasoning = usage.output_tokens_details?.reasoning_tokens ?? null;
  const withReasoning = usage.output_tokens + (reasoning ?? 0);
  return {
    inputTokens: usage.input_tokens,
    outputTokens:
      usage.total_tokens === usage.input_tokens + withReasoning
        ? withReasoning
        : usage.output_tokens,
    totalTokens: usage.total_tokens ?? null,
    cachedInputTokens: usage.input_tokens_details?.cached_tokens ?? null,
    cacheWriteTokens: usage.input_tokens_details?.cache_write_tokens ?? null,
    reasoningTokens: reasoning,
    toolUsePromptTokens: null,
    ...(usage.cost_in_usd_ticks !== undefined
      ? {
          providerUsage: {
            kind: 'xai',
            costInUsdTicks: usage.cost_in_usd_ticks,
          },
        }
      : writes != null
        ? {
            providerUsage: {
              kind: 'openai',
              cacheWrite30mTokens: writes.ttl_30m_tokens,
              cacheWrite12hTokens: writes.ttl_12h_tokens,
            },
          }
        : {}),
  };
}

/** A completed item; an unfinished one fails. */
const normalizeItem = Effect.fn('llm.responses.normalizeItem')(function* (
  item: OutputItem,
): Effect.fn.Return<Part, ModelError> {
  if ('status' in item && item.status === 'in_progress')
    return yield* fail(
      'Unfinished model items cannot form a completed tool exchange.',
    );
  return itemPart(item);
});

/** A call the provider stopped inside. Only a response that itself ended
 *  short explains one. */
const isCutCall = (item: OutputItem): boolean =>
  item.type === 'function_call' && item.status === 'incomplete';

function responseFailure(
  response: Pick<ResponseValue, 'status' | 'error' | 'usage'>,
): ModelError {
  const status = response.error
    ? statusOfErrorCode(response.error.code)
    : undefined;
  return new ModelError({
    kind: 'provider-rejection',
    message:
      response.error?.message ??
      `The model response ended with status ${response.status}.`,
    // A code the table does not name (a policy, the prompt, an image) fails
    // the same request the same way again.
    retryable:
      response.error == null ||
      (status !== undefined && isRetryableStatus(status)),
    cause: response.error,
    usage: response.usage ? responsesUsage(response.usage) : undefined,
  });
}

/**
 * A terminal snapshot as parts: its identity, usage and finish, with its
 * items for whatever no item event delivered.
 */
const terminalParts = Effect.fn('llm.responses.terminalParts')(function* (
  response: ResponseValue,
  type: string,
) {
  if (response.status !== type.slice('response.'.length))
    return yield* fail('The terminal event and response status disagree.');
  const usage = response.usage ? responsesUsage(response.usage) : undefined;
  // Only a failed response supplies a rejection. Treat a conflicting
  // snapshot as malformed before its error can trigger a resend or its
  // output can dispatch tools.
  if (response.status !== 'failed' && response.error != null)
    return yield* new ModelError({
      kind: 'provider-rejection',
      message: `The ${type} event also reported a failure.`,
      cause: { type, error: response.error },
      retryable: false,
      usage,
    });
  const incomplete = response.incomplete_details?.reason;
  if (
    response.status === 'incomplete' &&
    incomplete === 'reasoning_deadline_exceeded'
  )
    return yield* persistentDeadlineExpired(usage);
  if (
    response.status !== 'completed' &&
    (response.status !== 'incomplete' || incomplete == null)
  )
    return yield* responseFailure(response);
  const snapshot = yield* decodeWireOrFail(
    ResponseOutputSchema,
    'The response output is malformed or unsupported.',
    response.output,
  ).pipe(
    Effect.flatMap((items) =>
      response.status === 'completed' && items.some(isCutCall)
        ? fail('A completed response held an incomplete tool call.')
        : Effect.forEach(items, normalizeItem),
    ),
    Effect.mapError((error) => fillModelError(error, { usage })),
  );
  // A completed response states no reason, and its snapshot may list
  // only part of what streamed: the final content decides.
  let finishReason: TurnResult['finishReason'] | null = null;
  if (response.status === 'incomplete')
    finishReason =
      incomplete === 'max_output_tokens' ? 'length' : 'content-filter';
  return [
    { kind: 'identity', id: response.id },
    {
      kind: 'usage',
      usage: usage ?? null,
    },
    {
      kind: 'finish',
      finishReason,
      snapshot,
    },
  ] satisfies PartEvent[];
});

/**
 * One canonical input part as Responses content. Inline bytes travel as a
 * data URL; a document this binding already uploaded travels as its live
 * file id. An image outside the formats Responses takes is refused here,
 * before any request, rather than by the provider.
 */
export const responsesContent = Effect.fnUntraced(function* (
  part: InputPart,
  documents: DocumentAccess,
): Effect.fn.Return<OpenAI.Responses.ResponseInputContent, ModelError> {
  switch (part.kind) {
    case 'text':
      return { type: 'input_text', text: part.text };
    case 'image': {
      if (!takesImageInput('openai-responses', part))
        return yield* invalidRequest(
          'Responses takes PNG, JPEG, WEBP and single-frame GIF images; this image attachment is none of those.',
        );
      return {
        type: 'input_image',
        // The provider's own choice, rather than forcing high-detail cost.
        detail: 'auto',
        image_url: `data:${mediaTypeOf(part.mimeType)};base64,${part.base64}`,
      };
    }
    case 'document': {
      if (!documents.accepted)
        return yield* invalidRequest(
          'This Responses route takes no input files, so the document cannot be sent.',
        );
      const fileId = documents.fileIdFor(part);
      if (fileId !== null) return { type: 'input_file', file_id: fileId };
      const mediaType = mediaTypeOf(part.mimeType);
      return {
        type: 'input_file',
        // OpenAI reads the type off the name when the bytes are inline, and
        // the canonical document part carries no name of its own.
        filename: `document.${mediaType.split('/').pop() ?? 'bin'}`,
        file_data: `data:${mediaType};base64,${part.base64}`,
      };
    }
    case 'audio':
      return yield* invalidRequest(
        'Attach audio in a user message. Responses function results cannot contain audio.',
      );
    case 'video':
      return yield* invalidRequest(
        'Video attachments are not supported on Responses routes.',
      );
  }
});

/**
 * The document access one lowering consults: whether the route takes input
 * files at all, and the live file id this binding already holds for some
 * bytes, read against one clock reading for the whole lowering.
 */
export interface DocumentAccess {
  readonly accepted: boolean;
  readonly fileIdFor: FileIdFor;
}

// The event names are checked against the SDK's stream events, so an SDK
// rename fails the typecheck.
type StreamEventType = OpenAI.Responses.ResponseStreamEvent['type'];

const TERMINAL_EVENTS = new Set<string>([
  'response.completed',
  'response.incomplete',
  'response.failed',
] satisfies StreamEventType[]);
const RUNNING_SNAPSHOT_EVENTS = new Set<string>([
  'response.created',
  'response.queued',
  'response.in_progress',
] satisfies StreamEventType[]);
const isRejection = Schema.is(
  Schema.Struct({
    response: Schema.Struct({
      error: ResponseEventSchema.fields.response.fields.error,
      usage: Schema.optional(Schema.Unknown),
    }),
  }),
);

/** A running snapshot can recur on retrieval. Its interim output and
 * counts have no bearing on the identity of the work being observed. */
export const responseReceipt = Effect.fn('llm.responses.receipt')(function* (
  raw: unknown,
) {
  const {
    type,
    response: { id, status },
  } = yield* decodeWireOrFail(
    ResponseReceiptSchema,
    'The response has no valid identity or status.',
    raw,
  );
  if (
    RUNNING_SNAPSHOT_EVENTS.has(type) &&
    (status === 'queued' || status === 'in_progress')
  )
    return { id, running: true };
  if (TERMINAL_EVENTS.has(type) && type === `response.${status}`) {
    // The rejection's code decides the retry, independently of any
    // model, usage or output the provider included with it.
    const failure =
      status === 'failed' && isRejection(raw)
        ? responseFailure({
            status,
            error: raw.response.error,
            usage: yield* rejectionUsage(
              ResponseEventSchema.fields.response.fields.usage,
              raw.response.usage,
            ),
          })
        : undefined;
    return { id, running: false, failure };
  }
  return yield* new ModelError({
    kind: 'provider-rejection',
    message: `Unexpected response event ${type} with status ${status}.`,
    retryable: false,
  });
});

const DELTA_CHANNELS = new Map<string, Append['channel']>([
  ['response.output_text.delta', 'text'],
  ['response.refusal.delta', 'refusal'],
  ['response.reasoning_summary_text.delta', 'summary'],
  ['response.reasoning_text.delta', 'reasoning'],
] satisfies [StreamEventType, Append['channel']][]);
// Events that own no content: framing (output_item.done carries the item),
// the Codex backend's response.metadata notices (serving model, safety hints)
// and the transport's keepalive, which the SDK's own `accumulateResponse`
// takes beside the stream events and leaves the response unchanged by.
const FRAMING_EVENTS = new Set<string>([
  'response.content_part.added',
  'response.content_part.done',
  'response.output_text.done',
  'response.refusal.done',
  'response.reasoning_summary_part.added',
  'response.reasoning_summary_part.done',
  'response.reasoning_summary_text.done',
  'response.reasoning_text.done',
  'response.function_call_arguments.delta',
  'response.function_call_arguments.done',
  'response.metadata',
  'keepalive',
] satisfies (StreamEventType | 'response.metadata' | 'keepalive')[]);

const hasEventHeader = Schema.is(EventSchema);

/**
 * The one Responses event decoder, for HTTP and WebSocket streams and for
 * observation: each event, in strictly rising sequence order, as parts.
 */
function responsesWire(observedResponseId: string | undefined) {
  let sequence = -1;
  let lastSummary: string | undefined;
  return Effect.fnUntraced(function* (
    raw: unknown,
  ): Effect.fn.Return<readonly PartEvent[], ModelError> {
    if (!hasEventHeader(raw) || raw.sequence_number <= sequence)
      return yield* fail('The model emitted invalid or out-of-order events.');
    sequence = raw.sequence_number;
    const { type } = raw;
    if (RUNNING_SNAPSHOT_EVENTS.has(type)) {
      const { id } = yield* responseReceipt(raw);
      return [{ kind: 'identity', id }];
    }
    if (TERMINAL_EVENTS.has(type)) {
      const { response } = yield* decodeWireOrFail(
        ResponseEventSchema,
        'The response snapshot is malformed or unsupported.',
        raw,
      );
      // Rejections carry usage and can fail before the assembler sees
      // the identity. Never report another operation's bill on this one.
      if (
        observedResponseId !== undefined &&
        response.id !== observedResponseId
      )
        return yield* fail(
          'The retrieved response belongs to another operation.',
        );
      return yield* terminalParts(response, type);
    }
    if (
      type === 'response.output_item.added' ||
      type === 'response.output_item.done'
    ) {
      const { output_index: index, item } = yield* decodeWireOrFail(
        ItemEventSchema,
        'The model returned unsupported output content.',
        raw,
      );
      // A cut call stays open, so no completed response can hold it.
      return [
        type === 'response.output_item.added' || isCutCall(item)
          ? { kind: 'open', index, part: itemPart(item) }
          : { kind: 'close', index, content: yield* normalizeItem(item) },
      ];
    }
    const channel = DELTA_CHANNELS.get(type);
    if (channel !== undefined) {
      const delta = yield* decodeWireOrFail(
        DeltaEventSchema,
        'The model returned malformed progress content.',
        raw,
      );
      // Like the completed response, show each summary on a new line. A
      // summary can span many deltas, and each new item restarts its index.
      let text = delta.delta;
      if (channel === 'summary' && text) {
        const summary = delta.item_id + ':' + (delta.summary_index ?? 0);
        if (lastSummary !== undefined && lastSummary !== summary)
          text = '\n' + text;
        lastSummary = summary;
      }
      return [
        {
          kind: 'append',
          index: delta.output_index,
          channel,
          text,
          item: delta.item_id,
        },
      ];
    }
    if (FRAMING_EVENTS.has(type)) return [];
    return yield* unsupportedStreamEvent('OpenAI', type);
  });
}

/** A Responses stream from HTTP, WebSocket or a resumed observation. */
export const responseEvents = (
  chunks: Stream.Stream<unknown, ModelError>,
  origin: ResponseOrigin,
  options: Pick<AssemblyOptions, 'finalize' | 'observedResponseId'>,
): Stream.Stream<TurnEvent, ModelError> =>
  Stream.suspend(() =>
    assembleTurn(
      chunks.pipe(
        Stream.mapEffect(responsesWire(options.observedResponseId)),
        // The terminal snapshot finishes the response; HTTP EOF is not a condition.
        Stream.takeUntil(finishes),
      ),
      { origin, provider: 'The model', ...options },
    ),
  );

/** The Responses SDK's event stream: its failures classified the way both create and retrieve report them. */
export const sdkEvents = (
  source: AsyncIterable<unknown> & { readonly controller: AbortController },
  enrich: (error: ModelError) => ModelError,
) =>
  sdkStream(
    source,
    (cause) => enrich(openaiFailure(cause)),
    (cause) =>
      enrich(
        new ModelError({
          kind: 'transport',
          message: 'The model stream cleanup failed.',
          cause,
        }),
      ),
  );
