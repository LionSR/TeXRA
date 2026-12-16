// Node imports
import { isDeepStrictEqual } from 'node:util';

// Third-party imports
import { Effect } from 'effect';
import OpenAI from 'openai';

// Local imports - canonical model contract
import {
  replayableHistory,
  systemUpdateText,
  type ResponsesReasoningSettingSchema,
} from '../message.js';
import { sameModelOrigin } from '../protocol.js';
import { ModelError } from '../errors.js';
import {
  anchoredPrefix,
  anchorResponseId,
  coveredPrefix,
  type VerifiedPrefix,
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
 * Count the history entries covered by a continuation without reading
 * their attachments again. Each assistant part counts once, even when it
 * records an initial reasoning setting that produces no input item.
 */
function coveredItemCount(messages: ResponsesTurn['messages']): number {
  let total = 0;
  for (const message of messages) {
    if (message.role === 'tool') total += message.results.length;
    else total += message.role === 'assistant' ? message.content.length : 1;
  }
  return total;
}

type ResponsesTurn = Extract<ResolvedTurn, { protocol: 'openai-responses' }>;
type ReasoningSetting = typeof ResponsesReasoningSettingSchema.Type;
type AssistantContent = Extract<
  ResponsesTurn['messages'][number],
  { role: 'assistant' }
>['content'];

const sameSetting = (a: ReasoningSetting, b: ReasoningSetting): boolean =>
  a.effort === b.effort && a.mode === b.mode;

/** The setting an assistant message records, if it records one. */
const recordedSetting = (
  content: AssistantContent,
): ReasoningSetting | undefined => {
  for (const part of content)
    if (
      part.kind === 'reasoning' &&
      part.evidence?.kind === 'openai-responses-reasoning-setting'
    )
      return part.evidence.setting;
  return undefined;
};

/**
 * How a conversation's reasoning settings reach its requests. A request's
 * own `reasoning` is part of the prefix the reasoning before it was made
 * under, so changing it makes OpenAI drop that reasoning. Instead every
 * request carries the conversation's first setting (`baseline`), and a
 * `configuration_update` item stands where the setting changed, before the
 * output of the response that ran under it.
 * https://developers.openai.com/api/docs/guides/preserved-reasoning
 */
interface ReasoningSettings {
  /** The setting each request's own `reasoning` carries. */
  readonly baseline: ReasoningSetting;
  /** The setting this turn runs under. */
  readonly current: ReasoningSetting;
  /** The last setting in history, if any. */
  readonly previous: ReasoningSetting | undefined;
  /** The setting inherited from the stored response, or the baseline. */
  readonly inherited: ReasoningSetting;
  /** Offer the clock from the start so the tool list stays unchanged. */
  readonly clock: boolean;
}

/** Recover the first setting and the last settings before and after the
 *  continuation boundary. An unsupported route sends only its current setting. */
export function reasoningSettings(
  config: OpenAIResponsesConfiguration,
  turn: ResponsesTurn,
): ReasoningSettings | null {
  const reasoning = turn.controls.reasoning;
  const dialect = config.requestDialect;
  if (
    reasoning === null ||
    reasoning.mode === 'pro' ||
    dialect.kind !== 'openai' ||
    dialect.reasoningUpdates === undefined
  )
    return null;
  const current = { effort: reasoning.effort, mode: reasoning.mode };
  let first: ReasoningSetting | undefined;
  let previous: ReasoningSetting | undefined;
  let covered: ReasoningSetting | undefined;
  const from = turn.continuation?.coveredMessages ?? 0;
  for (const [index, message] of turn.messages.entries()) {
    if (message.role !== 'assistant' || !sameModelOrigin(message.origin, turn))
      continue;
    const setting = recordedSetting(message.content);
    if (setting === undefined) continue;
    first ??= setting;
    previous = setting;
    if (index < from) covered = setting;
  }
  const baseline = first ?? current;
  return {
    baseline,
    current,
    previous,
    inherited: covered ?? baseline,
    clock: dialect.reasoningUpdates === 'persistent',
  };
}

const configurationUpdate = (
  setting: ReasoningSetting,
): OpenAI.Responses.ResponseConfigurationUpdateItemParam => ({
  type: 'configuration_update',
  reasoning:
    setting.mode === 'persistent'
      ? { experimental: { persistent: { deadline: '24h' } } }
      : { effort: setting.effort },
});

/**
 * The turn's messages from entry `from` on as Responses input items. Each
 * tool result names its call, which may be one a continuation's covered
 * prefix made. Each change of setting precedes the next user message or,
 * within a tool loop, follows the tool results.
 */
const lowerMessages = Effect.fn('llm.responses.lowerMessages')(function* (
  turn: ResponsesTurn,
  from: number,
  config: OpenAIResponsesConfiguration,
  documents: DocumentAccess,
  settings: ReasoningSettings | null,
) {
  const dialect = config.requestDialect;
  const content = (part: InputPart) => responsesContent(part, documents);
  const invalidRequest = (message: string) =>
    new ModelError({ kind: 'invalid-request', message });
  const input: OpenAI.Responses.ResponseInput = [];
  let inForce = settings?.inherited;
  // We learn of a past change from the assistant's reply, after reading
  // the user input it applied to. Keep its insertion point until then.
  let userStart: number | undefined;
  const changeTo = (setting: ReasoningSetting | undefined) => {
    const at = userStart ?? input.length;
    userStart = undefined;
    if (inForce === undefined || setting === undefined) return;
    if (!sameSetting(inForce, setting))
      input.splice(at, 0, configurationUpdate(setting));
    inForce = setting;
  };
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
      userStart ??= input.length;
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
    changeTo(recordedSetting(message.content));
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
          // Lowered above, as an update where the setting changed.
          if (part.evidence?.kind === 'openai-responses-reasoning-setting')
            break;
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
  if (settings !== null) changeTo(settings.current);
  return input;
});

const RESPONSES_PREFIX_DOMAIN = 'texra-openai-responses-prefix-v1';

/**
 * The completed turn as the history keeps it: with the reasoning setting it
 * ran under where it is the conversation's first or a change, and with the
 * stored anchor its next round chains on, if the route stores and the turn
 * ended chainable.
 */
export function finishResponsesTurn(
  settings: ReasoningSettings | null,
  turn: ResponsesTurn,
  completed: TurnResult,
  previous?: VerifiedPrefix,
): TurnResult {
  const last = settings?.previous;
  const result: TurnResult =
    settings === null ||
    (last !== undefined && sameSetting(last, settings.current))
      ? completed
      : {
          ...completed,
          content: [
            {
              kind: 'reasoning',
              summary: [],
              evidence: {
                kind: 'openai-responses-reasoning-setting',
                setting: settings.current,
              },
            },
            ...completed.content,
          ],
        };
  // HTTP stored-response chaining is separate from temporary background retrieval.
  // https://developers.openai.com/api/docs/guides/conversation-state
  const responseId = anchorResponseId(result);
  if (!turn.controls.store || responseId === null) return result;
  const origin = { ...result.requestedOrigin, protocol: turn.protocol };
  // A continuation imported with extra origin fields can match this route
  // but use different bytes. Its successor always uses the binding's origin.
  const inherited =
    previous &&
    turn.continuation &&
    isDeepStrictEqual(turn.continuation.origin, origin)
      ? turn.continuation.anchor.coveredItems
      : undefined;
  const { added, ...covered } = anchoredPrefix(
    RESPONSES_PREFIX_DOMAIN,
    origin,
    turn,
    result.content,
    inherited === undefined ? undefined : previous,
  );
  const continuation: TurnResult['continuation'] = {
    origin,
    ...covered,
    anchor: {
      responseId,
      coveredItems: (inherited ?? 0) + coveredItemCount(added),
    },
  };
  return { ...result, continuation };
}

export const responseInput = Effect.fn('llm.responses.input')(function* (
  turn: ResponsesTurn,
  config: OpenAIResponsesConfiguration,
  uploads: UploadCache | null,
  settings: ReasoningSettings | null,
) {
  const documents: DocumentAccess = {
    accepted: config.supportsDocumentInput,
    fileIdFor: uploads === null ? () => null : yield* uploads.fileIds,
  };
  const continuation = turn.continuation;
  if (!continuation)
    return {
      wireInput: {
        input: yield* lowerMessages(turn, 0, config, documents, settings),
      },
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
    continuation.anchor.coveredItems !== coveredItemCount(prefix.messages)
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
    settings,
  );
  return {
    wireInput: { input, previous_response_id: continuation.anchor.responseId },
    prefix,
  };
});
