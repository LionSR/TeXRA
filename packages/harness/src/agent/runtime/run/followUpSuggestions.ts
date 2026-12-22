/**
 * The messages a person may send next, predicted while a run waits for one.
 *
 * The request branches off the conversation without touching it: the run's own
 * model, system text, tools and history, then one instruction. It repeats the
 * request the turn just made up to its last message, so the provider reads
 * nearly all of it from the prompt cache. That holds only while the system
 * text, tools, tool choice and effort are the run's, so none is changed here.
 *
 * What it answers is the run's `followup.suggested` row, which carries what
 * the request cost and is no part of the conversation the model reads.
 */
import { Effect, ScopedRef } from 'effect';

import { normalizeProviderError } from '@common/errors/sdkError/providerErrorFormat';
import { withLogChannel } from '@logger/effectLog';
import { SessionRoots } from '@platform/rootedFs';
import { Settings } from '@shared/config/settings';
import type { TokenUsageStats } from '@shared/schemas';
import type { HistoryMessage } from '@shared/session/historyTurns';
import { turnText } from '@shared/session/runFacts';
import { SessionLog } from '@shared/session/runHistory';
import type { RunState } from '@shared/session/runState';
import { SUGGEST_FOLLOW_UPS_SETTING } from '@shared/state/stateSettings';
import { collapseWhitespace } from '@utils/text/stringUtils';

import { ModelInvoker } from '../ModelInvoker';
import { AgentRun } from './AgentRun';
import {
  contextTokens,
  estimateMessageTokens,
  outputBudget,
} from './contextTokens';
import { chainedContinuation, type InvokeRequest } from './recordedRequest';

const CHANNEL = 'followUpSuggestions';

const MAX_SUGGESTIONS = 3;
/** A longer line is prose about the conversation, not a message to offer. */
const MAX_SUGGESTION_LENGTH = 200;

/** Room for a few lines and the thinking before them, at the run's effort. */
const MAX_OUTPUT_TOKENS = 4096;

/**
 * The input tokens the turn's last request may have paid full price for. The
 * suggestion's request repeats that one, so where the provider caches little
 * of the conversation (a route without a prompt cache), it would be billed
 * for all of it again: a long conversation there gets no suggestions.
 */
const MAX_UNCACHED_TOKENS = 10_000;

const INSTRUCTION = `Predict what the user will send next. Do not continue the task and do not call tools.

Write up to ${MAX_SUGGESTIONS} messages the user could send as they stand, likeliest first, one per line, without numbering, quotes or comments. Each is at most 15 words, in the user's language and from their point of view, and asks for something different from the others. If you asked a question, each message is an answer to it. If you offered options, each message picks one. Otherwise each names a specific next step for this work. Do not write thanks, praise or general offers.

If nothing is likely to follow, write only NONE.`;

/** The messages in an answer: its lines, less any list marker or quotes
 *  around them. */
function suggestionsIn(answer: string): string[] {
  const messages = answer.split('\n').flatMap((line) => {
    const message = collapseWhitespace(line)
      .replace(/^(?:[-*•]|\d+[.)])\s+/, '')
      .replace(/^(["'`])((?:(?!\1).)+)\1$/, '$2');
    return message === '' ||
      message === 'NONE' ||
      message.length > MAX_SUGGESTION_LENGTH
      ? []
      : [message];
  });
  return [...new Set(messages)].slice(0, MAX_SUGGESTIONS);
}

/**
 * Predict the messages that may follow the finished turn of `state` and
 * commit them. `offered` is what the run's next request would send, and
 * `last` what the turn's last request used, null when the provider did not
 * say. Never fails: a request that does is a warning, and the run waits
 * without suggestions. The wait interrupts it once input arrives.
 */
export const suggestFollowUps = Effect.fn('followUps.suggest')(
  function* (
    state: RunState,
    offered: Pick<InvokeRequest, 'system' | 'tools'>,
    last: TokenUsageStats | null,
  ) {
    const { runId, model, config: launched } = yield* AgentRun;
    // The person answers such a run in that service, which offers none.
    if (launched.messageSource !== undefined) return;
    if (!(yield* Settings.get(yield* SessionRoots, SUGGEST_FOLLOW_UPS_SETTING)))
      return;
    if (last === null) return;
    const { inputTokens, cachedInputTokens = 0, cacheWriteTokens = 0 } = last;
    if (
      inputTokens - cachedInputTokens - cacheWriteTokens >
      MAX_UNCACHED_TOKENS
    )
      return;
    const instruction: HistoryMessage = {
      role: 'user',
      content: [{ kind: 'text', text: INSTRUCTION }],
    };
    const { config, origin } = yield* ScopedRef.get(model);
    const maxOutputTokens = Math.min(MAX_OUTPUT_TOKENS, config.maxOutputTokens);
    // A window with no room for a few lines is about to be compacted.
    if (
      outputBudget(
        contextTokens(state) + estimateMessageTokens([instruction]),
        { config, maxOutputTokens, textOnly: false },
      ) !== null
    )
      return;
    const { turn, usage } = yield* (yield* ModelInvoker).call({
      mode: 'foreground',
      ...offered,
      messages: [...state.messages, instruction],
      maxOutputTokens,
      ...chainedContinuation(state, origin),
      fork: true,
    });
    // An answer cut short or one that calls a tool is no list of messages.
    // Its row still records what the request cost.
    const messages =
      turn.finishReason === 'stop' ? suggestionsIn(turnText(turn)) : [];
    if (messages.length === 0 && usage === null) return;
    yield* (yield* SessionLog).transact([
      {
        type: 'followup.suggested',
        aggregateId: runId,
        messages,
        ...(usage !== null && { usage }),
      },
    ]);
  },
  Effect.catch((error) => warnFailure(error)),
  Effect.catchDefect((defect) => warnFailure(defect)),
);

const warnFailure = (cause: unknown) =>
  Effect.logWarning(
    `No follow-up suggestions: ${normalizeProviderError(cause).message}`,
  ).pipe(withLogChannel(CHANNEL));
