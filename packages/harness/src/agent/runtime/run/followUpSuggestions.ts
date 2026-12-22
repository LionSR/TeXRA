/**
 * The messages a person may send next, predicted while a run waits for one.
 *
 * The request branches off the conversation without touching it: the run's own
 * model, system text, tools and history, then one instruction. It repeats the
 * request the turn just made up to its last message, so the provider reads
 * nearly all of it from the prompt cache. That holds only while the system
 * text, tools, tool choice and effort are the run's, so none is changed here.
 *
 * The model decides what to offer, and whether to: it reads how its earlier
 * offers fared from the run's rows. What is decided here is only what must be
 * known before it is asked: whether the request is cheap, and wanted at all.
 *
 * What it answers is the run's `followup.suggested` row, which carries what
 * the request cost and is no part of the conversation the model reads.
 */
import { Effect, ScopedRef } from 'effect';

import { classifyAgentError } from '@common/errors/failureVerdict';
import { withLogChannel } from '@logger/effectLog';
import { SessionRoots } from '@platform/rootedFs';
import { Settings } from '@shared/config/settings';
import {
  followUpKind,
  runEndErrorMessage,
  type RunId,
  type TokenUsageStats,
} from '@shared/schemas';
import type { HistoryMessage } from '@shared/session/historyTurns';
import { turnText } from '@shared/session/runFacts';
import { SessionLog } from '@shared/session/runHistory';
import type { RunState } from '@shared/session/runState';
import { SUGGEST_FOLLOW_UPS_SETTING } from '@shared/state/stateSettings';
import { collapseWhitespace, truncateSummary } from '@utils/text/stringUtils';

import { ModelInvoker } from '../ModelInvoker';
import { AgentRun } from './AgentRun';
import {
  contextTokens,
  estimateMessageTokens,
  outputBudget,
} from './contextTokens';
import { chainedContinuation, type InvokeRequest } from './recordedRequest';

const CHANNEL = 'followUpSuggestions';

/** What a composer has room for. */
const MAX_SUGGESTIONS = 3;
/** A longer line is prose about the conversation, not a message to offer. */
const MAX_SUGGESTION_LENGTH = 400;
/** The offers the model is shown again: each is read at full price. */
const MAX_RECALLED = 10;

/** Room for a few lines and the thinking before them, at the run's effort. */
const MAX_OUTPUT_TOKENS = 4096;

/**
 * The input tokens the turn's last request may have paid full price for. The
 * suggestion's request repeats that one, so where the provider caches little
 * of the conversation (a route without a prompt cache), it would be billed
 * for all of it again: a long conversation there gets no suggestions.
 */
const MAX_UNCACHED_TOKENS = 10_000;

/**
 * What the model is told, for it to judge whether anything is worth offering,
 * how many and what: where its answer appears, and how `earlier` offers fared.
 */
const instructionAfter = (
  earlier: string,
) => `Predict what the user will send next. Do not continue the task and do not call tools: this request and your answer are not part of the conversation.

The app shows each line you write in the user's empty input or beside it: the first fifty characters or so, and the rest when they point at it. Taking one puts the whole text in their draft, to edit or send; nothing is sent by itself. A suggestion helps when it is what they were about to type, or a step they will be glad you thought of, worded better than they would have taken the time to. It is in the way when it is generic, says the same as another, or assumes they agree with you when they may well not.
${earlier}
Judge from the conversation whether anything is worth offering now, and how many: there is room for ${MAX_SUGGESTIONS}, and fewer or none is often better. Look at your last answer as this user reads it, too. If it is hard to follow, or a proof, theory or draft is more complicated than what it shows, the step worth offering is often to clean it up or to look for a simpler one; name the part that needs it.

Write each as this user would, in their language, ready to send. Begin with what it asks for; add a sentence of detail only where it changes what you would do.

Answer with the messages alone, one per line, likeliest first. If none is worth offering, write only NONE.`;

/** How the run's latest offers fared, in words: what each held, and the
 *  message the person then sent. Empty before the first. */
const earlierOffers = Effect.fn(function* (runId: RunId) {
  const rows = yield* (yield* SessionLog).rows(runId, [
    'followup.suggested',
    'followup.queued',
    'followup.consumed',
  ]);
  const takenBack = new Set(
    rows.flatMap((row) =>
      row.type === 'followup.consumed' && row.disposition === 'dropped'
        ? [row.followUpId]
        : [],
    ),
  );
  const offers: { offered: readonly string[]; sent?: string }[] = [];
  for (const row of rows) {
    if (row.type === 'followup.suggested') {
      offers.push({ offered: row.messages });
      continue;
    }
    const last = offers.at(-1);
    if (
      last !== undefined &&
      last.sent === undefined &&
      row.type === 'followup.queued' &&
      followUpKind(row.content) === 'user' &&
      'text' in row.content &&
      !takenBack.has(row.followUpId)
    )
      last.sent = truncateSummary(row.content.text, MAX_SUGGESTION_LENGTH);
  }
  const lines = offers.flatMap(({ offered, sent }) =>
    sent === undefined
      ? []
      : [
          `- You offered ${offered.length === 0 ? 'nothing' : offered.map((message) => JSON.stringify(message)).join(', ')}. They sent ${JSON.stringify(sent)}.`,
        ],
  );
  return lines.length === 0
    ? ''
    : `
What you offered earlier in this conversation, and what they then sent:
${lines.slice(-MAX_RECALLED).join('\n')}

This shows how the user writes and whether your offers are of use to them. If they keep writing something else, offer something different, or nothing. What they did not send stays in a list they can open, so repeat one only when it is now the likeliest.
`;
});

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
      content: [
        { kind: 'text', text: instructionAfter(yield* earlierOffers(runId)) },
      ],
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
    `No follow-up suggestions: ${runEndErrorMessage(classifyAgentError(cause))}`,
  ).pipe(withLogChannel(CHANNEL));
