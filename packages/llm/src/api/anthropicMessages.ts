// Node imports
import { Buffer } from 'node:buffer';

// Third-party imports
import Anthropic, {
  APIError,
  APIConnectionError,
  toFile,
} from '@anthropic-ai/sdk';
import { DateTime, Effect, Record, Schema, type Scope, Stream } from 'effect';

// Local imports - canonical model contract
import {
  FILE_UPLOAD_LIFETIME_SECONDS,
  type AnthropicMessagesConfiguration,
  type Model,
  type ResolvedTurn,
  type TurnResult,
} from '../turn.js';
import { assembleTurn } from './assembleTurn.js';
import { replayPrefix, turnInputs } from './turnInput.js';
import { replayableHistory, systemUpdateText } from '../message.js';
import {
  ImageMimeTypeSchema,
  mediaTypeOf,
  originOf,
  takesImageInput,
} from '../protocol.js';
import {
  invalidRequest,
  ModelError,
  sdkHttpFailure,
  sdkModelError,
} from '../errors.js';
import {
  decodeStreamEvent,
  parseOutboundToolArguments,
  refuseAmbientHeaders,
  sdkStream,
  wireFail as fail,
} from './transport.js';
import {
  filesApiUploads,
  uploadedFileSchema,
  type FileIdFor,
} from './uploadCache.js';
import {
  BlockSchema,
  EventSchema,
  StopSchema,
  UsageSchema,
} from './anthropicMessagesWire.js';
import { messageThreads, type SdkSource } from './anthropicThreads.js';
import {
  finishes,
  type InputPart,
  type Part,
  type PartEvent,
} from './parts.js';
import type { BetaThinkingConfigParam } from '@anthropic-ai/sdk/resources/beta/messages';
import type {
  ContentBlockParam,
  MessageCreateParamsStreaming,
  MessageParam,
  ToolResultBlockParam,
} from '@anthropic-ai/sdk/resources/messages';

function sdkFailure(cause: unknown): ModelError {
  return sdkModelError(
    cause,
    sdkHttpFailure(cause, APIError, APIConnectionError),
    'The Anthropic transport failed.',
  );
}

const inputPart = Effect.fnUntraced(function* (
  part: InputPart,
  /** The live file id this binding holds for some bytes, or `null`. */
  fileIdFor: FileIdFor,
) {
  if (part.kind === 'text') return { type: 'text', text: part.text } as const;
  if (part.kind === 'image') {
    // The row's types are `ImageMimeTypeSchema`'s, so a taken image's type
    // narrows to the SDK's.
    const mediaType = mediaTypeOf(part.mimeType);
    if (
      takesImageInput('anthropic-messages', part) &&
      Schema.is(ImageMimeTypeSchema)(mediaType)
    )
      return {
        type: 'image',
        source: { type: 'base64', media_type: mediaType, data: part.base64 },
      } as const;
  }
  if (
    part.kind === 'document' &&
    mediaTypeOf(part.mimeType) === 'application/pdf'
  ) {
    // Only this binding's own live upload stands in for the bytes.
    const fileId = fileIdFor(part);
    return fileId !== null
      ? ({
          type: 'document',
          source: { type: 'file', file_id: fileId },
        } as const)
      : ({
          type: 'document',
          source: {
            type: 'base64',
            media_type: 'application/pdf',
            data: part.base64,
          },
        } as const);
  }
  return yield* invalidRequest(
    'Anthropic supports materialized text, exact image MIME types and PDF bytes.',
  );
});

/** The assistant message replayed in history or added to an open thread. */
const assistantMessage = Effect.fnUntraced(function* (
  parts: TurnResult['content'],
): Effect.fn.Return<MessageParam, ModelError> {
  // The history carries reasoning and evidence only from this origin,
  // and no Anthropic part carries evidence beside its reasoning.
  const content: ContentBlockParam[] = [];
  for (const part of parts) {
    if (part.kind === 'message') {
      for (const child of part.content) {
        if (child.kind !== 'text')
          return yield* invalidRequest(
            'Anthropic cannot replay foreign refusal content.',
          );
        content.push({ type: 'text', text: child.text });
      }
    } else if (part.kind === 'local-call') {
      content.push({
        type: 'tool_use',
        id: part.providerCallId,
        name: part.name,
        input: yield* parseOutboundToolArguments(part.argumentsText),
      });
    } else {
      const onlyContent =
        part.content?.length === 1 ? part.content.at(0) : undefined;
      if (
        part.evidence?.kind === 'anthropic-thinking-signature' &&
        onlyContent !== undefined
      ) {
        content.push({
          type: 'thinking',
          thinking: onlyContent.text,
          signature: part.evidence.signature,
        });
      } else if (part.evidence?.kind === 'anthropic-redacted-thinking') {
        content.push({
          type: 'redacted_thinking',
          data: part.evidence.data,
        });
      } else
        return yield* invalidRequest(
          'Anthropic reasoning requires exact signed or redacted provider evidence.',
        );
    }
  }
  return { role: 'assistant', content };
});

const invocationBody = Effect.fn('llm.anthropic.invocationBody')(function* (
  turn: Extract<ResolvedTurn, { protocol: 'anthropic-messages' }>,
  config: AnthropicMessagesConfiguration,
  fileIdFor: FileIdFor,
  previous?: ResolvedTurn['messages'],
  encoded?: MessageCreateParamsStreaming,
) {
  const controls = turn.controls;
  if (
    controls.thinking.mode === 'enabled' &&
    controls.thinking.budgetTokens >= controls.maxOutputTokens
  ) {
    return yield* invalidRequest(
      'Anthropic manual thinking requires a budget below the output limit.',
    );
  }
  const prefix = replayPrefix(turn, previous, encoded);
  const messages: MessageParam[] = prefix?.value.messages.slice() ?? [];
  const history = yield* replayableHistory(turn.messages, turn, prefix?.length);
  const lowerPart = (part: InputPart) => inputPart(part, fileIdFor);
  for (const [index, message] of history.entries()) {
    if (message.role === 'system') {
      // Native where the model takes it and the API accepts it: after a user
      // turn, and last or before an assistant turn.
      const next = history[index + 1];
      messages.push(
        config.supportsSystemMessages &&
          messages.at(-1)?.role === 'user' &&
          (next === undefined || next.role === 'assistant')
          ? { role: 'system', content: message.text }
          : {
              role: 'user',
              content: [{ type: 'text', text: systemUpdateText(message.text) }],
            },
      );
    } else if (message.role === 'user') {
      messages.push({
        role: 'user',
        content: yield* Effect.forEach(message.content, lowerPart),
      });
    } else if (message.role === 'tool') {
      const content: ToolResultBlockParam[] = [];
      for (const { call, result } of message.answered) {
        content.push({
          type: 'tool_result',
          tool_use_id: call.providerCallId,
          is_error: result.status === 'error',
          content: yield* Effect.forEach(result.content, lowerPart),
        });
      }
      messages.push({ role: 'user', content });
    } else {
      messages.push(yield* assistantMessage(message.content));
    }
  }
  const tools: NonNullable<MessageCreateParamsStreaming['tools']> = [];
  for (const tool of turn.tools) {
    if (tool.parameters.type !== 'object')
      return yield* invalidRequest(
        `Tool "${tool.name}": Anthropic local tools require JSON object parameter schemas.`,
      );
    tools.push({
      name: tool.name,
      description: tool.description,
      input_schema: { ...tool.parameters, type: 'object' },
    });
  }
  const { thinking } = controls;
  const wireThinking: MessageCreateParamsStreaming['thinking'] =
    thinking.mode === 'disabled'
      ? { type: 'disabled' }
      : thinking.mode === 'adaptive'
        ? { type: 'adaptive', display: thinking.display }
        : {
            type: 'enabled',
            display: thinking.display,
            budget_tokens: thinking.budgetTokens,
          };
  const body: MessageCreateParamsStreaming = {
    model: turn.requestedModel,
    max_tokens: controls.maxOutputTokens,
    messages,
    stream: true,
    ...(turn.system === undefined ? {} : { system: turn.system }),
    ...(controls.effort === null
      ? {}
      : { output_config: { effort: controls.effort } }),
    thinking: wireThinking,
    ...(controls.cache === 'disabled'
      ? {}
      : { cache_control: { type: 'ephemeral', ttl: controls.cache } }),
    ...(tools.length === 0
      ? {}
      : {
          tools,
          tool_choice: { type: 'auto' },
        }),
  };
  if (turn.system && body.cache_control) {
    body.system = [
      {
        type: 'text',
        text: turn.system,
        cache_control: body.cache_control,
      },
    ];
  }
  return { encoded: body, prefix: prefix?.value };
});

const FINISH = {
  end_turn: 'stop',
  max_tokens: 'length',
  tool_use: 'tool-calls',
} as const;

type StartedMessage = Extract<
  typeof EventSchema.Type,
  { type: 'message_start' }
>['message'];

/**
 * What a request to Anthropic's own API asks for when the history around a
 * thinking block has changed since the model wrote it. A run changes it on
 * purpose: a summary or the agent's own edit replaces earlier messages and
 * keeps later ones, a fork offers other tools, a plugin is switched on. The
 * API refuses such a request by default; this drops the affected blocks and
 * reports each one. Requests with thinking off take no such setting.
 */
const dropStaleThinking = (
  thinking: MessageCreateParamsStreaming['thinking'],
): BetaThinkingConfigParam | undefined =>
  thinking?.type === 'adaptive' || thinking?.type === 'enabled'
    ? {
        ...thinking,
        block_binding: { prefix_mismatch_behavior: 'drop_block' },
      }
    : thinking;

/** The canonical receipt of Anthropic's cumulative counters. */
function canonicalUsage(
  usage: typeof UsageSchema.Type,
): NonNullable<TurnResult['usage']> {
  const uncached = usage.input_tokens ?? null;
  const cached = usage.cache_read_input_tokens ?? null;
  const creation = usage.cache_creation_input_tokens ?? null;
  const inputTokens =
    uncached !== null && cached !== null && creation !== null
      ? uncached + cached + creation
      : null;
  const outputTokens = usage.output_tokens ?? null;
  return {
    inputTokens,
    outputTokens,
    cachedInputTokens: cached,
    cacheWriteTokens: creation,
    totalTokens:
      inputTokens !== null && outputTokens !== null
        ? inputTokens + outputTokens
        : null,
    reasoningTokens: usage.output_tokens_details?.thinking_tokens ?? null,
    toolUsePromptTokens: null,
    providerUsage: {
      kind: 'anthropic',
      uncachedInputTokens: uncached,
      cacheCreation5mTokens:
        usage.cache_creation?.ephemeral_5m_input_tokens ?? null,
      cacheCreation1hTokens:
        usage.cache_creation?.ephemeral_1h_input_tokens ?? null,
    },
  };
}

/** The canonical part a content block opens. */
function blockPart(block: typeof BlockSchema.Type): Part {
  switch (block.type) {
    case 'text':
      return { kind: 'message', content: [{ kind: 'text', text: '' }] };
    case 'thinking':
      return {
        kind: 'reasoning',
        summary: [],
        content: [{ kind: 'text', text: '' }],
        evidence: block.signature
          ? { kind: 'anthropic-thinking-signature', signature: block.signature }
          : null,
      };
    case 'redacted_thinking':
      return {
        kind: 'reasoning',
        summary: [],
        evidence: { kind: 'anthropic-redacted-thinking', data: block.data },
      };
    case 'tool_use':
      // A start carries no arguments, so a call no delta extends is `{}`.
      return {
        kind: 'local-call',
        providerCallId: block.id,
        name: block.name,
        argumentsText: '{}',
      };
  }
}

/**
 * One response's Messages events as parts: message_start carries the
 * identity, message_delta the stop and cumulative usage, and message_stop
 * finishes them. Where each block lands is the assembly's to refuse (a gap,
 * a reopened position, progress outside an open block, a block left open
 * at the finish); the order blocks arrive in is not checked, since the
 * content is keyed by index. This keeps only what the Messages framing
 * alone knows: that a thinking block ends signed, and that a response cut
 * short leaves no call to run.
 */
function anthropicWire(
  onStart: (message: StartedMessage) => Effect.Effect<void>,
) {
  let started = false;
  let called = false;
  /** Thinking blocks opened and not yet signed, by index. */
  const unsigned = new Set<number>();
  let stop: typeof StopSchema.Type = {};
  let usage: typeof UsageSchema.Type = {};

  return Effect.fnUntraced(function* (
    raw: unknown,
  ): Effect.fn.Return<PartEvent[], ModelError> {
    const event = yield* decodeStreamEvent(
      'Anthropic',
      EventSchema,
      'Anthropic returned a malformed stream event.',
      raw,
    );
    if (event.type === 'message_start') {
      const message = event.message;
      if (
        started ||
        message.stop_reason != null ||
        message.stop_details != null ||
        message.container != null
      )
        return yield* fail('Anthropic returned an invalid initial message.');
      started = true;
      usage = message.usage;
      yield* onStart(message);
      return [{ kind: 'identity', id: message.id }];
    }
    if (!started)
      return yield* fail('Anthropic emitted content before message identity.');
    if (event.type === 'message_delta') {
      if (event.delta.container != null)
        return yield* fail(
          'Anthropic returned container state, which this request does not use.',
          'invalid-request',
        );
      stop = event.delta;
      // These counters are cumulative; null/omission means no update, never zero or addition.
      usage = {
        ...usage,
        ...Object.fromEntries(
          Object.entries(event.usage).filter(([, value]) => value != null),
        ),
      };
      return [];
    }
    if (event.type === 'message_stop') {
      const reason = stop.stop_reason;
      if (reason == null)
        return yield* fail(
          'Anthropic stopped without complete content and a terminal reason.',
        );
      if (reason === 'pause_turn')
        return yield* fail(
          'Anthropic paused hosted execution requires a separate supported continuation protocol.',
          'invalid-request',
        );
      // The one overflow every protocol reports the same way: the error
      // the other providers raise as an HTTP failure. Anthropic billed the
      // input it read before stopping, so the failure carries its usage.
      if (reason === 'model_context_window_exceeded')
        return yield* new ModelError({
          kind: 'context-overflow',
          message:
            "Anthropic stopped: the request exceeds the model's context window.",
          usage: canonicalUsage(usage),
        });
      // A refused response is discarded whole: its text is partial, its
      // calls must not run, and the same request would be refused again.
      if (reason === 'refusal')
        return yield* new ModelError({
          kind: 'provider-rejection',
          message:
            'An Anthropic safety classifier stopped this response, so none of it was used.',
          retryable: false,
          usage: canonicalUsage(usage),
        });
      // An incomplete response cannot leave a call to run, and thinking cut
      // before its signature cannot be replayed.
      if (reason === 'max_tokens' && (called || unsigned.size > 0))
        return yield* new ModelError({
          kind: 'provider-rejection',
          message:
            'Anthropic reached the output limit before the response was complete, so none of it was used.',
          retryable: false,
          usage: canonicalUsage(usage),
        });
      if (unsigned.size > 0)
        return yield* fail('Anthropic thinking ended without its signature.');
      return [
        { kind: 'usage', usage: canonicalUsage(usage) },
        { kind: 'finish', finishReason: FINISH[reason] },
      ];
    }
    if (stop.stop_reason != null)
      return yield* fail(
        'Anthropic emitted content after terminal message metadata.',
      );
    if (event.type === 'content_block_start') {
      const block = event.content_block;
      if (
        (block.type === 'text' && (block.citations?.length ?? 0) > 0) ||
        (block.type === 'tool_use' &&
          (block.toolset_name != null || !Record.isEmptyRecord(block.input)))
      )
        return yield* fail(
          'Anthropic citations, toolsets and nonempty streamed argument placeholders are unsupported.',
          'invalid-request',
        );
      if (block.type === 'thinking' && block.signature.length === 0)
        unsigned.add(event.index);
      if (block.type === 'tool_use') called = true;
      const initial =
        (block.type === 'text' && block.text) ||
        (block.type === 'thinking' && block.thinking);
      return [
        { kind: 'open', index: event.index, part: blockPart(block) },
        ...(initial
          ? [
              {
                kind: 'append',
                index: event.index,
                channel: block.type === 'text' ? 'text' : 'reasoning',
                text: initial,
              } as const,
            ]
          : []),
      ];
    }
    const { index } = event;
    if (event.type === 'content_block_stop') return [{ kind: 'close', index }];
    const delta = event.delta;
    if (delta.type === 'signature_delta') {
      unsigned.delete(index);
      return [
        {
          kind: 'evidence',
          index,
          evidence: {
            kind: 'anthropic-thinking-signature',
            signature: delta.signature,
          },
        },
      ];
    }
    if (delta.type === 'text_delta')
      return [
        {
          kind: 'append',
          index,
          channel: 'text',
          text: delta.text,
        },
      ];
    if (delta.type === 'thinking_delta')
      return [
        {
          kind: 'append',
          index,
          channel: 'reasoning',
          text: delta.thinking,
        },
      ];
    return [
      {
        kind: 'append',
        index,
        channel: 'arguments',
        text: delta.partial_json,
      },
    ];
  });
}

/** Stable Messages protocol, without a transcript owner or SDK emitters;
 *  its uploads live in the caller's scope. */
export const anthropicMessagesModel = Effect.fn('llm.anthropicMessages.model')(
  function* (
    config: AnthropicMessagesConfiguration,
    transport: { readonly apiKey: string; readonly fetch?: typeof fetch },
  ): Effect.fn.Return<Model, ModelError, Scope.Scope> {
    if (!transport.apiKey) {
      return yield* invalidRequest(
        'Anthropic Messages requires an explicit API key.',
      );
    }
    // The SDK otherwise lets these ambient headers override selected credentials and protocol.
    yield* refuseAmbientHeaders(
      'ANTHROPIC_CUSTOM_HEADERS',
      'Anthropic Messages does not support ANTHROPIC_CUSTOM_HEADERS; the selected binding must determine its request headers.',
    );
    const origin = originOf(config);
    const client = new Anthropic({
      apiKey: transport.apiKey,
      authToken: null,
      baseURL: config.deployment.endpoint,
      fetch: transport.fetch,
      maxRetries: 0,
      logLevel: 'off',
      timeout: 600_000,
    });
    const uploads = yield* filesApiUploads({
      providerName: 'Anthropic',
      model: origin.requestedModel,
      request: (call) =>
        Effect.tryPromise({
          try: (signal) => call(signal, {}),
          catch: (cause) => sdkFailure(cause),
        }),
      parseUploaded: Schema.decodeUnknownResult(
        uploadedFileSchema(
          Schema.DateTimeUtcFromString,
          DateTime.toEpochMillis,
        ),
      ),
      create: async (upload, signal) =>
        client.files.upload(
          {
            file: await toFile(
              Buffer.from(upload.base64, 'base64'),
              upload.filename,
              { type: upload.mimeType },
            ),
            expires_in_seconds: FILE_UPLOAD_LIFETIME_SECONDS,
          },
          { signal },
        ),
      remove: (fileId, signal) => client.files.delete(fileId, null, { signal }),
    });
    const { prepareTurn, wire } = turnInputs(
      origin,
      false,
      (input) => {
        // A manual thinking budget at or above a smaller requested limit (a
        // summary sized to the context left) is left off that request
        // rather than refused.
        const maxOutputTokens =
          input.maxOutputTokens ?? config.defaults.maxOutputTokens;
        const { thinking } = config.defaults;
        const fits =
          thinking.mode !== 'enabled' ||
          thinking.budgetTokens < maxOutputTokens;
        return {
          maxOutputTokens,
          thinking: fits ? thinking : ({ mode: 'disabled' } as const),
          effort: config.defaults.effort,
          cache: config.defaults.cache,
        };
      },
      uploads,
      (turn, fileIdFor, previous, encoded?: MessageCreateParamsStreaming) =>
        invocationBody(turn, config, fileIdFor, previous, encoded),
    );

    // The beta fields go only to Anthropic's own API: a compatible endpoint
    // may refuse them, or ignore a thread and answer without the history.
    const official =
      URL.parse(config.deployment.endpoint)?.hostname === 'api.anthropic.com';
    const send = messageThreads({
      official,
      open: (body, thread) =>
        Effect.flatMap(Effect.abortSignal, (signal) =>
          Effect.tryPromise({
            try: (): PromiseLike<SdkSource> =>
              official
                ? client.beta.messages.create(
                    {
                      ...body,
                      thinking: dropStaleThinking(body.thinking),
                      ...(thread !== undefined && { thread }),
                      betas: [
                        'thinking-binding-controls-2026-08-01',
                        ...(thread === undefined
                          ? []
                          : ['message-threads-2026-08-12']),
                      ],
                    },
                    { signal },
                  )
                : client.messages.create(body, { signal }),
            catch: sdkFailure,
          }),
        ),
      assistantMessage,
    });
    const reportDropped = ({ input_transformations }: StartedMessage) => {
      const dropped = (input_transformations ?? []).filter(
        ({ type, reason }) =>
          type === 'thinking_dropped' && reason === 'prefix_binding_mismatch',
      ).length;
      return dropped === 0
        ? Effect.void
        : Effect.logWarning(
            `Anthropic left out ${dropped} thinking block(s) written before the history, system text or tools ahead of them changed.`,
          );
    };
    const streamTurn: Model['streamTurn'] = (input) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const { encoded: body, prefix } = yield* wire(input, 'foreground');
          const { source, finalize } = yield* send(body, prefix);
          const chunks = yield* sdkStream(source, sdkFailure);
          return assembleTurn(
            chunks.pipe(
              Stream.mapEffect(anthropicWire(reportDropped)),
              // message_stop finishes the response; HTTP EOF is not an additional condition.
              Stream.takeUntil(finishes),
            ),
            { origin, provider: 'Anthropic', finalize },
          );
        }),
      );
    return Object.freeze({
      prepareTurn,
      streamTurn,
      uploadFile: uploads.uploadFile,
    });
  },
);
