/**
 * `context`: the agent's own view of its run, which it reads (`view`) and
 * edits (`replace`). The view is the messages the next request sends, as
 * the run's state holds them while the response that made the call is
 * dispatched, so its indices end before that response. A `replace` writes
 * nothing itself: its result records the replacement (`contextEdit`), the
 * run's state keeps it waiting (`RunFacts.contextEdits`), and the loop
 * writes its `context.edit` at the next request boundary, on the run's
 * fiber (`agentEditsAtBoundary`). So this tool checks every rule an edit
 * must meet against the view it was given: what it accepts applies, and
 * what it refuses changes nothing.
 */
import { Clock, Effect, Schema, ScopedRef } from 'effect';
import { requestRates } from '@texra-ai/llm';

import { inRunSession, type RunToolCall } from '@agent/runtime/RunCall';
import type { BoundModel } from '@agent/runtime/modelAccess/ModelAccess';
import { unpreparedHistory } from '@agent/runtime/providerMessages';
import { agentReplacement } from '@agent/runtime/run/compaction';
import {
  contextTokens,
  estimateMessageTokens,
} from '@agent/runtime/run/contextTokens';
import {
  ContextReplaceSchema,
  NonNegativeIntSchema,
  runsScript,
  ToolError,
  type HistoryMessage,
  type StoredInputPart,
} from '@shared/schemas';
import type { RunState } from '@shared/session/runState';
import { defineTool } from '@tools/core/definition';
import { nullishWithDefault } from '@tools/core/inputSchema';
import type { ToolAnswer } from '@tools/core/result';
import {
  formatCompactTokenCount,
  formatResultCount,
  truncateSummary,
} from '@utils/text/stringUtils';

const ContextInputSchema = Schema.Union([
  Schema.Struct({
    // An omitted or null `action` is a `view`, the call with no side.
    action: nullishWithDefault(
      Schema.Literal('view'),
      'view',
      'Read the view (the default).',
    ),
  }),
  Schema.Struct({
    action: Schema.Literal('replace'),
    from: NonNegativeIntSchema.annotate({
      description:
        'Zero-based inclusive index of the first message to replace.',
    }),
    to: NonNegativeIntSchema.annotate({
      description:
        'Zero-based exclusive end index (one past the last message to replace).',
    }),
    with: Schema.NonEmptyString.annotate({
      description: 'The text that stands in for those messages.',
    }),
  }),
]);
type ContextInput = typeof ContextInputSchema.Type;

/** How long a message's preview runs. */
const PREVIEW_LENGTH = 120;

/** What one message of the view is, for an agent choosing what to replace. */
const MessageKindSchema = Schema.Literals([
  'text',
  'tool-call',
  'tool-result',
  'summary',
  'system',
]);
type MessageKind = typeof MessageKindSchema.Type;

/** What a call answers a script: the view it read, or the replacement it
 *  recorded. */
const ContextReturnsSchema = Schema.Union([
  Schema.Struct({
    action: Schema.Literal('view'),
    window: Schema.Finite,
    tokens: Schema.Finite,
    /** What the last request did with the prompt cache; null when the
     *  provider did not say. */
    cache: Schema.NullOr(
      Schema.Struct({
        read: Schema.Finite,
        written: Schema.NullOr(Schema.Finite),
        /** An estimate; null when the cache's lifetime is not known. */
        expiresInSeconds: Schema.NullOr(Schema.Finite),
      }),
    ),
    messages: Schema.Array(
      Schema.Struct({
        index: Schema.Finite,
        role: Schema.String,
        kind: MessageKindSchema,
        tokens: Schema.Finite,
        preview: Schema.String,
      }),
    ),
    pending: Schema.Array(
      Schema.Struct({ from: Schema.Finite, to: Schema.Finite }),
    ),
  }),
  Schema.Struct({
    action: Schema.Literal('replace'),
    ...ContextReplaceSchema.fields,
    /** The tool's estimate of the tokens the replacement saves. */
    freed: Schema.Int,
    /** Its estimate of the unchanged tokens after the range that leave the
     *  prompt cache because of this replacement. */
    uncached: Schema.Int,
    /** How many requests after the next one it takes for the saved tokens to
     *  outweigh that; null when it saves none. */
    paysOffAfter: Schema.NullOr(Schema.Int),
  }),
]);
type ContextAnswer = ToolAnswer<typeof ContextReturnsSchema.Encoded>;

/** An input's text, its media named. */
const inputText = (content: readonly StoredInputPart[]) =>
  content
    .map((part) => (part.kind === 'text' ? part.text : `[${part.kind}]`))
    .join(' ');

/** The text a message holds, its media named, in reading order. */
function messageText(message: HistoryMessage): string {
  switch (message.role) {
    case 'system':
      return message.text;
    case 'user':
      return inputText(message.content);
    case 'tool':
      return inputText(message.results.flatMap(({ content }) => content));
    case 'assistant':
      return message.content
        .flatMap((part) => {
          if (part.kind === 'message')
            return part.content.map((piece) => piece.text);
          if (part.kind === 'local-call')
            return [`${part.name}(${part.argumentsText})`];
          return [];
        })
        .join(' ');
  }
}

function kindOf(message: HistoryMessage): MessageKind {
  switch (message.role) {
    case 'system':
      return 'system';
    case 'tool':
      return 'tool-result';
    case 'assistant':
      return message.content.some((part) => part.kind === 'local-call')
        ? 'tool-call'
        : 'text';
    case 'user':
      return message.kind === undefined ? 'text' : 'summary';
  }
}

/** The run's view as this call reads it, or why it has none to edit: a
 *  script's own run has no conversation, only the call it runs. */
const viewOf = Effect.fn('context.viewOf')(function* (call: RunToolCall) {
  if (runsScript(call.run.config))
    return yield* new ToolError(
      "A script's own run has no conversation to read or edit: its one response is the script.",
    );
  return yield* call.state;
});

/** What the provider's prompt cache holds of the run's last request, as far
 *  as it says. Each use restarts the lifetime, so it counts from that
 *  request. TeXRA's requests use the shortest lifetime a provider sells. */
const cacheOf = (
  { promptCache }: RunState,
  { config }: BoundModel,
  now: number,
) => {
  if (promptCache === null) return null;
  const { read, written, at } = promptCache;
  const factors = config.capabilities.cacheWriteFactors;
  const minutes =
    factors?.['5m'] !== undefined
      ? 5
      : factors?.['30m'] !== undefined
        ? 30
        : null;
  return {
    read,
    written,
    expiresInSeconds:
      minutes === null
        ? null
        : Math.max(0, Math.round(minutes * 60 - (now - at) / 1000)),
  };
};

/**
 * What replacing `range` tokens by `replacement` tokens costs in cache reads,
 * with `uncached` unchanged tokens after them that the next request then
 * writes again: how many requests after that one it takes to save more, at
 * the bound model's rates. A view that is `cold` from the range on is written
 * again with or without the edit.
 */
const paysOffAfter = (
  { config }: BoundModel,
  tokens: number,
  {
    range,
    replacement,
    uncached,
    cold,
  }: {
    readonly range: number;
    readonly replacement: number;
    readonly uncached: number;
    readonly cold: boolean;
  },
): number | null => {
  const freed = range - replacement;
  if (freed <= 0) return null;
  if (cold) return 0;
  const { cacheWriteFactors } = config.capabilities;
  const write = cacheWriteFactors?.['5m'] ?? cacheWriteFactors?.['30m'] ?? 1;
  const read = requestRates(config, tokens).cacheDiscountFactor;
  const extra = write * (replacement + uncached) - read * (range + uncached);
  return extra <= 0 ? 0 : Math.ceil(extra / (read * freed));
};

const view = Effect.fn('context.view')(function* (
  call: RunToolCall,
): Effect.fn.Return<ContextAnswer, ToolError> {
  const state = yield* viewOf(call);
  const bound = yield* ScopedRef.get(call.run.model);
  const messages = state.messages.map((message, index) => {
    const text = messageText(message);
    return {
      index,
      role: message.role,
      kind: kindOf(message),
      tokens: estimateMessageTokens([message]),
      preview: truncateSummary(text, PREVIEW_LENGTH),
    };
  });
  const value = {
    action: 'view' as const,
    window: bound.config.contextWindow,
    tokens: contextTokens(state),
    cache: cacheOf(state, bound, yield* Clock.currentTimeMillis),
    messages,
    pending: state.contextEdits.map(({ from, to }) => ({ from, to })),
  };
  const { cache } = value;
  const lines = [
    `${formatResultCount(messages.length, 'message')}, about ${formatCompactTokenCount(value.tokens)} tokens of a ${formatCompactTokenCount(value.window)} window. Message ${messages.length} is the response that made this call.`,
    cache === null
      ? 'Prompt cache: the provider did not report it.'
      : [
          `Prompt cache: the last request read ${formatCompactTokenCount(cache.read)} tokens from it`,
          cache.written === null
            ? ''
            : ` and wrote ${formatCompactTokenCount(cache.written)}`,
          cache.expiresInSeconds === null
            ? '; its lifetime is not known.'
            : cache.expiresInSeconds === 0
              ? '; it has probably expired.'
              : `; it expires in about ${cache.expiresInSeconds} seconds unless another request uses it.`,
        ].join(''),
    ...messages.map(
      (m) =>
        `[${m.index}] ${m.role} ${m.kind} ~${formatCompactTokenCount(m.tokens)}: ${m.preview}`,
    ),
    ...value.pending.map(
      ({ from, to }) => `Replacement already asked for: [${from}, ${to}).`,
    ),
  ];
  return {
    status: 'executed',
    output: lines.join('\n'),
    summary: `${formatResultCount(messages.length, 'message')}, ~${formatCompactTokenCount(value.tokens)} tokens`,
    value,
  };
});

const replace = Effect.fn('context.replace')(function* (
  call: RunToolCall,
  { from, to, with: text }: Extract<ContextInput, { action: 'replace' }>,
): Effect.fn.Return<ContextAnswer, ToolError> {
  const state = yield* viewOf(call);
  const { messages } = state;
  const refused = (why: string) =>
    new ToolError(`Messages [${from}, ${to}) were not replaced: ${why}`);
  if (from >= to)
    return yield* refused('the range is empty; `to` must be above `from`.');
  if (to > messages.length)
    return yield* refused(
      `the view holds messages 0 to ${messages.length - 1}, and message ${messages.length} is the response that made this call, which cannot be replaced.`,
    );
  const overlapping = state.contextEdits.find(
    (asked) => asked.from < to && from < asked.to,
  );
  if (overlapping !== undefined)
    return yield* refused(
      `this response already asked to replace [${overlapping.from}, ${overlapping.to}), which overlaps it. Ranges of one response index the same view and must not overlap.`,
    );
  const replacement = agentReplacement(text);
  const edited = [
    ...messages.slice(0, from),
    replacement,
    ...messages.slice(to),
  ];
  if (unpreparedHistory(edited) !== null)
    return yield* refused(
      'it would separate a tool call from its result. A message that calls tools and the tool results right after it must both be in the range or both outside it.',
    );
  const range = estimateMessageTokens(messages.slice(from, to));
  const replaced = estimateMessageTokens([replacement]);
  const freed = range - replaced;
  const bound = yield* ScopedRef.get(call.run.model);
  const cache = cacheOf(state, bound, yield* Clock.currentTimeMillis);
  // An earlier replacement of this response already takes everything after
  // its range out of the cache.
  const firstEdit = Math.min(
    messages.length,
    ...state.contextEdits.map((asked) => asked.from),
  );
  const cold =
    firstEdit < from ||
    (cache !== null &&
      (cache.expiresInSeconds === 0 ||
        (cache.read === 0 && cache.written === 0)));
  const uncached = cold
    ? 0
    : estimateMessageTokens(messages.slice(to, firstEdit));
  const after = paysOffAfter(bound, contextTokens(state), {
    range,
    replacement: replaced,
    uncached,
    cold,
  });
  const contextEdit = { from, to, with: text };
  return {
    status: 'executed',
    output: `Messages [${from}, ${to}) will be replaced by your text before your next request, freeing about ${formatCompactTokenCount(freed)} tokens. ${
      after === null
        ? 'Your text is no shorter than what it replaces, so this saves nothing.'
        : after === 0
          ? 'It costs no more than keeping them, from the next request on.'
          : `About ${formatCompactTokenCount(uncached)} unchanged tokens after them leave the prompt cache, so it saves money only after about ${formatResultCount(after, 'request')} beyond the next.`
    }`,
    summary: `Replace messages ${from}–${to - 1}`,
    value: {
      action: 'replace',
      ...contextEdit,
      freed,
      uncached,
      paysOffAfter: after,
    },
    contextEdit,
  };
});

/** The `context` tool: read and edit the run's own model view. */
export const ContextTool = defineTool({
  name: 'context',
  // A barrier: a call reads the replacements its earlier siblings asked
  // for, so they run one at a time, in order.
  lane: 'barrier',
  returns: ContextReturnsSchema,
  description: `Inspect or edit the message context sent on your next request.

- \`view\` (default) lists each message's index, role, kind, estimated token count, and preview, plus the window size, current token usage, what the last request read from and wrote to the prompt cache and about when that expires, and pending replacements from this response.
- \`replace\` requires \`from\`, \`to\`, and \`with\`. Before your next request, it replaces messages [from, to) with one message containing \`with\`. Indices match the view snapshot when this response started, and multiple ranges in one response must not overlap. A range cannot include the current response and must keep each tool call together with its results.

Replaced messages remain in stored history, so the user still sees them and the executions tool (when available) can still read them at /executions/current/conversation. A replacement ends prompt-cache reuse and any provider-side continuation from the first replaced message onward, so the next request pays full input price for everything after that point, or for everything when the system text changed meanwhile. The result estimates how many requests it takes to save more than that. An edit near the end of the context, or several in one response, costs least. Preserve the substance of what the user asked.`,
  schema: ContextInputSchema,
  execute: (input: ContextInput) =>
    inRunSession((call) =>
      input.action === 'replace' ? replace(call, input) : view(call),
    ),
});
