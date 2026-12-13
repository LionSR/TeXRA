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
import { Effect, Schema, ScopedRef } from 'effect';

import { inRunSession, type RunToolCall } from '@agent/runtime/RunCall';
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
} from '@shared/schemas';
import type { HistoryMessage } from '@shared/session/historyTurns';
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
  }),
]);
type ContextAnswer = ToolAnswer<typeof ContextReturnsSchema.Encoded>;

/** The text a message holds, its media named, in reading order. */
function messageText(message: HistoryMessage): string {
  switch (message.role) {
    case 'system':
      return message.text;
    case 'user':
      return message.content
        .map((part) => (part.kind === 'text' ? part.text : `[${part.kind}]`))
        .join(' ');
    case 'tool':
      return message.results
        .flatMap(({ content }) =>
          content.map((part) =>
            part.kind === 'text' ? part.text : `[${part.kind}]`,
          ),
        )
        .join(' ');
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
    messages,
    pending: state.contextEdits.map(({ from, to }) => ({ from, to })),
  };
  const lines = [
    `${formatResultCount(messages.length, 'message')}, about ${formatCompactTokenCount(value.tokens)} tokens of a ${formatCompactTokenCount(value.window)} window. Message ${messages.length} is the response that made this call.`,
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
  const freed =
    estimateMessageTokens(messages.slice(from, to)) -
    estimateMessageTokens([replacement]);
  const contextEdit = { from, to, with: text };
  return {
    status: 'executed',
    output: `Messages [${from}, ${to}) will be replaced by your text before your next request, freeing about ${formatCompactTokenCount(freed)} tokens.`,
    summary: `Replace messages ${from}–${to - 1}`,
    value: { action: 'replace', ...contextEdit, freed },
    contextEdit,
  };
});

/** The `context` tool: read and edit the run's own model view. */
export const ContextTool = defineTool({
  name: 'context',
  // It reads the run's state and records a request: running it again
  // answers the same from the same rows.
  replay: 'safe',
  // A barrier: a call reads the replacements its earlier siblings asked
  // for, so they run one at a time, in order.
  lane: 'barrier',
  returns: ContextReturnsSchema,
  description: `Inspect or edit the message context sent on your next request.

- \`view\` (default) lists each message's index, role, kind, estimated token count, and preview, plus the window size, current token usage, and pending replacements from this response.
- \`replace\` requires \`from\`, \`to\`, and \`with\`. Before your next request, it replaces messages [from, to) with one message containing \`with\`. Indices match the view snapshot when this response started, and multiple ranges in one response must not overlap. A range cannot include the current response and must keep each tool call together with its results.

Replaced messages remain in stored history, so the user still sees them and the executions tool (when available) can still read them at /executions/current/conversation. A replacement ends prompt-cache reuse and any provider-side continuation from the first replaced message onward, so the next request pays full input price for everything after that point. Preserve the substance of what the user asked.`,
  schema: ContextInputSchema,
  execute: (input: ContextInput) =>
    inRunSession((call) =>
      input.action === 'replace' ? replace(call, input) : view(call),
    ),
});
