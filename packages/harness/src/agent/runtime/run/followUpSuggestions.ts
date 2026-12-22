/**
 * The next steps a person can choose from, written while a run waits for one:
 * each is a whole message, and choosing it sends it. Writing their own is the
 * exception, so a finished turn offers steps unless the work is over.
 *
 * The request branches off the conversation without touching it: the run's own
 * model, system text, tools and history, then one instruction. It repeats the
 * request the turn just made up to its last message, so the provider reads
 * nearly all of it from the prompt cache. That holds only while the system
 * text, tools, tool choice and effort are the run's, so none is changed here.
 *
 * The model decides what to offer: it reads how its earlier offers fared from
 * the run's rows. What is decided here is only what must be known before it is
 * asked: whether the request is cheap, and wanted at all.
 *
 * What it answers is the run's `followup.suggested` row, which carries what
 * the request cost and is no part of the conversation the model reads.
 */
import { Effect, ScopedRef } from 'effect';

import { normalizeProviderError } from '@common/errors/sdkError/providerErrorFormat';
import { withLogChannel } from '@logger/effectLog';
import { SessionRoots } from '@platform/rootedFs';
import { Settings } from '@shared/config/settings';
import {
  followUpKind,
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

/** What a person reads at a glance, and a composer has room for. */
const MAX_SUGGESTIONS = 4;
/** A longer line is prose about the conversation, not a step to offer. */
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
 * What the model is told: that it leads, what a choice does once taken, and
 * how `earlier` offers fared.
 */
const instructionAfter = (
  earlier: string,
) => `Offer the user what to do next, as choices. Do not continue the task and do not call tools: this request and your answer are not part of the conversation.

The app lists each line you write under your last answer. The user takes one with a single press: it is sent to you as their message, unedited, and you start on it at once. Most users only choose and rarely write, so where this work goes depends on what you offer.

Lead. You know this work better than anyone who has read only your answer, so decide what would bring the user's goal closest and put that first, at its full size: the whole step, not a cautious part of it. Make each of the others a real alternative that leads somewhere else, such as a different approach, a test of the step most likely to be wrong, a stronger or more general result, or the result written up. If your last answer is hard to follow, or a proof, theory or draft is more complicated than what it shows, one choice cleans up the part that needs it or looks for a simpler one. If your last answer asked the user something or left them a decision, the choices are the answers to it, the one you recommend first.

Each choice must be enough for you to start without asking anything back. Name the result, file, case or method it is about. Leave out what would fit any conversation ("continue", "explain more"), what is already done, and what the user has turned down. The line speaks for the user, so give them no opinion or fact they have not expressed, and if the step deletes something, spends money or sends anything out of the project, say so in the line.
${earlier}
Write each as this user would say it to you, in their language: one sentence, under 25 words, beginning with what it asks for.

Answer with 2 to ${MAX_SUGGESTIONS} choices alone, one per line. Write only NONE if the user has ended the conversation or nothing is left to do.`;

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

This shows how the user writes and where they want to go. When they wrote their own message, your choices missed it: aim where that message points. What they did not take stays in a list they can open, so repeat one only when it is now the best step.
`;
});

/** The choices in an answer: its lines, less any list marker or quotes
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
 * Ask for the steps that may follow the finished turn of `state` and commit
 * them. `offered` is what the run's next request would send, and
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
    // An answer cut short or one that calls a tool is no list of choices.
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
