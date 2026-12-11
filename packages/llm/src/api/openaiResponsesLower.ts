// Third-party imports
import { Effect, Number as Num } from 'effect';
import OpenAI from 'openai';

// Local imports - canonical model contract
import { replayableHistory, systemUpdateText } from '../message.js';
import { sameModelOrigin } from '../protocol.js';
import { ModelError } from '../errors.js';
import {
  anchoredPrefix,
  anchorResponseId,
  coveredPrefix,
} from './continuation.js';
import { onOpenAiEndpoint } from './responsesConfiguration.js';
import {
  responsesContent,
  type DocumentAccess,
} from './openaiResponsesCodec.js';
import type {
  OpenAIResponsesConfiguration,
  ResolvedTurn,
  TurnResult,
} from '../turn.js';
import type { UploadCache } from './uploadCache.js';
import type { InputPart } from './parts.js';

/**
 * How many items the messages lower to: one per tool result, one per user
 * message, one per assistant content part. A continuation's covered prefix is
 * counted with this instead of lowered, so the bytes it covers are never
 * materialized again; a count that drifts from the lowering fails the
 * continuation's `coveredItems` check loudly.
 */
const coveredItemCount = (
  prefix: Extract<ResolvedTurn, { protocol: 'openai-responses' }>['messages'],
): number =>
  Num.sumAll(
    prefix.map((message) => {
      if (message.role === 'tool') return message.results.length;
      return message.role === 'assistant' ? message.content.length : 1;
    }),
  );

/**
 * The turn's messages from entry `from` on as Responses input items. Each
 * tool result names its call, which may be one a continuation's covered
 * prefix made.
 */
const lowerMessages = Effect.fn('llm.responses.lowerMessages')(function* (
  turn: Extract<ResolvedTurn, { protocol: 'openai-responses' }>,
  from: number,
  config: OpenAIResponsesConfiguration,
  documents: DocumentAccess,
) {
  const dialect = config.requestDialect;
  const content = (part: InputPart) => responsesContent(part, documents);
  const invalidRequest = (message: string) =>
    new ModelError({ kind: 'invalid-request', message });
  const input: OpenAI.Responses.ResponseInput = [];
  for (const message of yield* replayableHistory(turn.messages, turn, from)) {
    if (message.role === 'tool') {
      for (const { call, result } of message.answered) {
        // A result that carries only text keeps the plain string output
        // the API has always taken. Attachments keep `result.content` order
        // so a label still sits next to the file it names.
        let output: string | OpenAI.Responses.ResponseInputContent[];
        if (result.content.every((part) => part.kind === 'text')) {
          const text = result.content.map((part) => part.text).join('');
          output = result.status === 'error' ? `Error: ${text}` : text;
        } else {
          const lowered = yield* Effect.forEach(result.content, content);
          output =
            result.status === 'error'
              ? [{ type: 'input_text' as const, text: 'Error: ' }, ...lowered]
              : lowered;
        }
        input.push({
          type: 'function_call_output',
          call_id: call.providerCallId,
          output,
        });
      }
      continue;
    }
    if (message.role === 'system') {
      // A developer message outranks user text; elsewhere it is user text.
      input.push(
        onOpenAiEndpoint(config)
          ? { role: 'developer', content: message.text }
          : { role: 'user', content: systemUpdateText(message.text) },
      );
      continue;
    }
    if (message.role === 'user') {
      // The SDK accepts audio in user messages only. Raw PCM also needs a
      // sample rate, which the attachment does not carry.
      const parts: OpenAI.Responses.ResponseUserInputContent[] = [];
      for (const part of message.content) {
        if (part.kind !== 'audio') {
          parts.push(yield* content(part));
          continue;
        }
        if (!config.supportsAudioInput)
          return yield* invalidRequest(
            'This Responses route cannot accept audio.',
          );
        const mime = part.mimeType.toLowerCase();
        if (
          ![
            'audio/wav',
            'audio/mpeg',
            'audio/mp4',
            'audio/webm',
            'audio/ogg',
          ].includes(mime)
        )
          return yield* invalidRequest(
            'Use WAV, MP3, M4A, WebM or Ogg for Responses audio.',
          );
        const url = `data:${mime};base64,${part.base64}`;
        if (url.length > 50 * 1024 * 1024)
          return yield* invalidRequest(
            'The inline audio data URL exceeds 50 MiB.',
          );
        parts.push({ type: 'input_audio', audio_url: url });
      }
      input.push({ role: 'user', content: parts });
      continue;
    }
    // The history carries reasoning and evidence only from this origin.
    for (const part of message.content) {
      switch (part.kind) {
        case 'message': {
          if (part.evidence) {
            input.push({
              type: 'message',
              role: 'assistant',
              id: part.evidence.itemId,
              status: part.evidence.status,
              ...(part.evidence.phase !== undefined
                ? { phase: part.evidence.phase }
                : {}),
              content: part.content.map((child) =>
                child.kind === 'text'
                  ? { type: 'output_text', text: child.text, annotations: [] }
                  : { type: 'refusal', refusal: child.text },
              ),
            });
          } else {
            if (part.content.some((child) => child.kind !== 'text'))
              return yield* invalidRequest(
                'Responses refusal history requires its original message evidence.',
              );
            input.push({
              role: 'assistant',
              content: part.content.map((child) => child.text).join(''),
            });
          }
          break;
        }
        case 'reasoning': {
          if (part.evidence?.kind === 'openai-responses-timing') {
            input.push(part.evidence.item);
            break;
          }
          if (part.evidence?.kind !== 'openai-responses-reasoning') {
            return yield* invalidRequest(
              'Responses reasoning requires its original provider evidence.',
            );
          }
          input.push({
            type: 'reasoning',
            id: part.evidence.itemId,
            summary: part.summary.map((child) => ({
              type: 'summary_text',
              text: child.text,
            })),
            ...(part.content !== undefined
              ? {
                  content: part.content.map((child) => ({
                    type: 'reasoning_text' as const,
                    text: child.text,
                  })),
                }
              : {}),
            ...(part.evidence.status !== undefined
              ? { status: part.evidence.status }
              : {}),
            ...(part.evidence.encryptedContent !== undefined
              ? { encrypted_content: part.evidence.encryptedContent }
              : {}),
          });
          break;
        }
        case 'local-call': {
          input.push({
            type: 'function_call',
            call_id: part.providerCallId,
            name: part.name,
            ...(dialect.kind === 'chatgpt'
              ? { namespace: dialect.toolNamespace }
              : {}),
            arguments: part.argumentsText,
            ...(part.evidence?.itemId !== undefined
              ? { id: part.evidence.itemId }
              : {}),
            ...(part.evidence?.status !== undefined
              ? { status: part.evidence.status }
              : {}),
          });
          break;
        }
      }
    }
  }
  return input;
});

const RESPONSES_PREFIX_DOMAIN = 'texra-openai-responses-prefix-v1';

/**
 * The completed turn with the stored anchor its next round chains on, if the
 * route stores and the turn ended chainable.
 */
export function withResponsesContinuation(
  turn: Extract<ResolvedTurn, { protocol: 'openai-responses' }>,
  result: TurnResult,
): TurnResult {
  // HTTP stored-response chaining is separate from temporary background retrieval.
  // https://developers.openai.com/api/docs/guides/conversation-state
  const responseId = anchorResponseId(result);
  if (!turn.controls.store || responseId === null) return result;
  const origin = { ...result.requestedOrigin, protocol: turn.protocol };
  const { prefix, ...covered } = anchoredPrefix(
    RESPONSES_PREFIX_DOMAIN,
    origin,
    turn,
    result.content,
  );
  const continuation: TurnResult['continuation'] = {
    origin,
    ...covered,
    anchor: {
      responseId,
      // Counted, not lowered: the covered prefix is never materialized
      // again, and the same count validates the continuation later.
      coveredItems: coveredItemCount(prefix),
    },
  };
  return { ...result, continuation };
}

export const responseInput = Effect.fn('llm.responses.input')(function* (
  turn: Extract<ResolvedTurn, { protocol: 'openai-responses' }>,
  config: OpenAIResponsesConfiguration,
  uploads: UploadCache | null,
) {
  const documents: DocumentAccess = {
    accepted: config.supportsDocumentInput,
    fileIdFor: uploads === null ? () => null : yield* uploads.fileIds,
  };
  const continuation = turn.continuation;
  if (!continuation)
    return {
      input: yield* lowerMessages(turn, 0, config, documents),
    };
  const prefix = coveredPrefix(
    RESPONSES_PREFIX_DOMAIN,
    continuation.origin,
    turn,
    continuation,
  );
  if (
    prefix === undefined ||
    !sameModelOrigin(turn, continuation.origin) ||
    continuation.anchor.coveredItems !== coveredItemCount(prefix)
  )
    return yield* new ModelError({
      kind: 'invalid-request',
      message: 'Continuation does not cover the exact prefix the request sent.',
    });
  // The stored response already holds the covered prefix, so only the
  // uncovered suffix is lowered: a covered document's bytes are never
  // materialized again. Its results still name the calls the prefix made.
  const input = yield* lowerMessages(
    turn,
    continuation.coveredMessages,
    config,
    documents,
  );
  return {
    input,
    previous_response_id: continuation.anchor.responseId,
  };
});
