/**
 * The edits of the model's view a run writes on its own fiber at a request
 * boundary, each a `context.edit`: a summary by an extra model call (cause
 * `compaction`, trigger `context-limit` at the threshold share of the bound
 * model's window, `user` for a `/compact`, `overflow` after a request the
 * window could not hold), or a replacement the agent wrote itself with its
 * `context` tool (cause `edit`), which calls no model. The request each
 * precedes waits for it. A summary, made through the invoker's priced
 * `call` (no row records its attempts), is one user message of `kind`
 * `summary`; an agent's replacement is one of `kind` `replacement`, which
 * the `context` tool's view reads back. A threshold summary replaces the middle of the view
 * alone (`rangeOf`): the summaries before it and the newest messages stay
 * as they were written. Every edit, skip and failure is logged and shown as
 * a compaction activity. The fork seed (`forkRun.ts`) is the one other
 * writer of a `context.edit`, as a run's first row.
 */
import { Cause, Effect, Exit, Ref, ScopedRef } from 'effect';
import { hostedDeadline } from '@texra-ai/llm';

import { startCompactionActivity } from '@agent/trace/traceLogs';
import { withLogChannel } from '@logger/effectLog';
import { SessionRoots } from '@platform/rootedFs';
import { Settings } from '@shared/config/settings';
import { roundedUtilizationPercent } from '@shared/runs/contextUtilization';
import { formatResultCount } from '@utils/text/stringUtils';
import type { ModelFailure } from '@shared/schemas';
import type { RunCell } from '@shared/session/runHistory';
import { turnText } from '@shared/session/runFacts';
import type { HistoryMessage } from '@shared/session/historyTurns';
import type { RunState } from '@shared/session/runState';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { AgentRun } from './AgentRun';
import {
  contextTokens,
  estimateMessageTokens,
  outputBudget,
} from './contextTokens';
import { ModelInvoker } from '../ModelInvoker';
import type { InvokeRequest } from './recordedRequest.js';
import { MODEL_COMPACTION_THRESHOLD_SETTING } from '@shared/state/stateSettings';

const CHANNEL = 'compaction';

/** Prepended to a summary applied back into the conversation as a user
 *  message, so the model tells it from what the user wrote: the same
 *  marker for every provider. The run reads the message's `kind`. */
const COMPACTION_SUMMARY_PREFIX = '[Previous conversation summary]\n\n';

/** Prepended to the text an agent replaced part of its context with, so
 *  the model tells it from what the user wrote. */
const AGENT_REPLACEMENT_PREFIX = '[Context you replaced]\n\n';

/** The one message an agent's replacement `text` stands as in the view. */
export const agentReplacement = (text: string): HistoryMessage => ({
  role: 'user',
  kind: 'replacement',
  content: [{ kind: 'text', text: `${AGENT_REPLACEMENT_PREFIX}${text}` }],
});

// An edit invalidates the stored response ID. If it removes the message
// that set the deadline still running, that part is replayed alone with its
// original identity.
function retainedDeadline(
  messages: readonly HistoryMessage[],
  from: number,
  to: number,
): HistoryMessage[] {
  for (let i = messages.length - 1; i >= from; i--) {
    const message = messages[i];
    if (message?.role !== 'assistant') continue;
    const deadline = hostedDeadline(message);
    if (deadline === undefined) continue;
    return deadline !== 'ended' && i < to
      ? [{ ...message, content: [deadline] }]
      : [];
  }
  return [];
}

/** The message a `/compact` on an idle run wakes it with (`followUpReader`);
 *  the compaction at that turn's request boundary takes the request. */
export const COMPACTION_REQUEST =
  'The user requested immediate context compaction. Do not start a new task. Continue only far enough for the runtime to process any available compaction, and do not claim that compaction has completed.';

/** A context update for a normal summary, the whole system prompt after overflow. */
const COMPACTION_INSTRUCTIONS = `Summarize the conversation for the next turn. Do not continue the task or call tools. Preserve:
- The original user request and goals
- All key decisions made
- File paths and code changes discussed or made
- Tool call results and their outcomes
- Current state of the task (what is done, what is pending)
- Any errors encountered and how they were resolved

Write a structured summary with enough context to continue the task. Output only the summary.`;

/** Final user instruction that makes the compaction task explicit after
 *  history that opens with `kept` summaries the view keeps. */
const compactionUserPrompt = (kept: number) =>
  kept === 0
    ? 'Summarize the conversation history above now. Follow the compaction instructions exactly and output only the summary.'
    : `The conversation above opens with ${formatResultCount(kept, 'earlier summary')}, each marked "${COMPACTION_SUMMARY_PREFIX.trim()}". They remain in the conversation unchanged. Summarize only what follows them, and do not repeat what they already cover. Follow the compaction instructions exactly and output only the summary.`;

/** The share of the threshold a threshold summary leaves as written: the
 *  newest messages, which the model goes on reading whole. */
const TAIL_SHARE = 1 / 3;

/**
 * The measure of a slice of `state`'s view. The estimate is four characters
 * a token, and text that is not English prose (another script, LaTeX, code)
 * is several times off it, so a slice is measured as its share of the run's
 * own size, which holds the provider's count of the view. The system text
 * and tool declarations are in that count and not in the estimate, so a
 * slice reads a little large and the tail a little short, never over.
 */
const tokensOf = (state: RunState) => {
  const scale =
    contextTokens(state) / Math.max(1, Math.ceil(state.messageStats.total));
  return (slice: readonly HistoryMessage[]) =>
    scale * estimateMessageTokens(slice);
};

/**
 * The messages `[from, to)` a summary replaces. A `/compact` and an
 * overflow summarize everything. A threshold summary leaves two parts of
 * the view as they were written:
 *
 * - the summaries earlier compactions left at its start, each written once
 *   from the messages it replaced and never summarized again, until
 *   together they outgrow `tail`, when this summary takes them too;
 * - the newest messages, as many as fit in `tail` tokens and never fewer
 *   than the newest exchange: the last assistant message and what follows
 *   it (the results of its calls, or the input that came after), which the
 *   model has not answered yet.
 *
 * The tail never starts on a tool message, whose calls are in the assistant
 * message before it.
 */
function rangeOf(
  state: RunState,
  trigger: Trigger,
  tail: number,
): { readonly from: number; readonly to: number } {
  const { messages } = state;
  if (trigger !== 'context-limit') return { from: 0, to: messages.length };
  const tokens = tokensOf(state);
  const first = messages.findIndex(
    (message) => message.role !== 'user' || message.kind !== 'summary',
  );
  const summaries = first === -1 ? messages.length : first;
  const from = tokens(messages.slice(0, summaries)) > tail ? 0 : summaries;
  let to = Math.max(
    messages.findLastIndex(({ role }) => role === 'assistant'),
    from,
  );
  let kept = tokens(messages.slice(to));
  while (to > from) {
    const next = kept + tokens(messages.slice(to - 1, to));
    if (next > tail) break;
    to -= 1;
    kept = next;
  }
  while (messages[to]?.role === 'tool') to += 1;
  return { from, to };
}

/** Why a compaction runs, as its `context.edit` records it (`trigger`),
 *  and how its debug line names it. */
const TRIGGER_DEBUG = {
  user: 'manually requested',
  'context-limit': 'token threshold exceeded',
  overflow: 'context window exceeded',
} as const;

type Trigger = keyof typeof TRIGGER_DEBUG;
type SummaryPrefix = Pick<InvokeRequest, 'system' | 'tools'>;

/** Finish `activity` with what an edit from `tokensBefore` to `tokens`
 *  freed of a `contextWindow`, and for an agent's edit how many messages it
 *  `replaced`. */
const completed = (
  finish: Effect.Success<ReturnType<typeof startCompactionActivity>>,
  tokensBefore: number,
  tokens: number,
  contextWindow: number,
  replaced?: number,
) => {
  const tokensAfter = Math.max(1, tokens);
  return finish({
    state: 'completed',
    freed: {
      tokens: tokensBefore - tokensAfter,
      utilizationBefore: roundedUtilizationPercent(tokensBefore, contextWindow),
      utilizationAfter: roundedUtilizationPercent(tokensAfter, contextWindow),
    },
    ...(replaced !== undefined && { replaced }),
  });
};

/** A threshold summary that came to nothing: the view's size then, and the
 *  model that was asked. */
export interface Unsummarized {
  readonly tokens: number;
  readonly modelId: RunState['modelId'];
}

/**
 * Summarize the part of the history `rangeOf` names on the run's binding
 * now in force, the one its summary call goes out on, and land the summary
 * on `cell`, on the caller's fiber: messages `[from, to)` are replaced by it, and a provider-side
 * continuation over the old history is dropped with them. The state is unchanged when that part is too
 * short to summarize or the summary failed, each logged and shown as the
 * compaction's activity, never silent and never a stop.
 */
const compact = Effect.fn('compaction.compact')(function* (
  cell: RunCell,
  trigger: Trigger,
  offered: SummaryPrefix | null,
  /** The tokens a threshold summary leaves as written. */
  tail: number = 0,
  /** Takes the attempt when a summary was tried and came to nothing. */
  unsummarized?: Ref.Ref<Unsummarized | null>,
) {
  const { runId, logger, model } = yield* AgentRun;
  const bound = yield* ScopedRef.get(model);
  const state = yield* cell.current;
  const { from, to } = rangeOf(state, trigger, tail);
  // A threshold summary's range leaves the tail out, and the threshold is
  // three tails, so a range that holds anything holds most of the view:
  // one long message (a file read whole) is worth its summary. A `/compact`
  // or an overflow of a prompt and its reply has nothing to summarize.
  if (trigger === 'context-limit' ? to === from : to - from <= 2) {
    if (trigger !== 'context-limit')
      yield* Effect.logDebug(
        'Conversation too short for compaction, skipping',
      ).pipe(withLogChannel(CHANNEL));
    return yield* cell.current; // nothing landed
  }
  const contextWindow = bound.config.contextWindow;
  const tokensBefore = contextTokens(state);
  yield* Effect.logDebug(
    `Compacting conversation (${TRIGGER_DEBUG[trigger]})`,
  ).pipe(
    Effect.annotateLogs({
      data: {
        inputTokens: tokensBefore,
        utilizationPercent: roundedUtilizationPercent(
          tokensBefore,
          contextWindow,
        ),
        contextWindow,
      },
    }),
    withLogChannel(CHANNEL),
  );
  const finish = yield* startCompactionActivity(logger);
  if (unsummarized)
    yield* Ref.set(unsummarized, {
      tokens: tokensBefore,
      modelId: state.modelId,
    });
  // A threshold summary leaves out the tail. A manual one sends the whole
  // view, so reserve room for its two extra messages (conservatively one
  // token per character). When they would fill the window, use the same
  // smaller request as overflow recovery, without tools or context updates.
  const prompt = compactionUserPrompt(from);
  // The provider's count of the whole view is the safest size. Where that
  // alone fills the window, a threshold summary is sized without its tail,
  // measured as `rangeOf` measures it.
  const input =
    trigger === 'context-limit' && tokensBefore >= contextWindow
      ? tokensBefore - tokensOf(state)(state.messages.slice(to))
      : tokensBefore +
        (trigger === 'user'
          ? COMPACTION_INSTRUCTIONS.length + prompt.length
          : 0);
  const prefix =
    trigger === 'user' && contextWindow > 0 && input >= contextWindow
      ? null
      : offered;
  // Earlier summaries provide context but stay outside the replaced range.
  const conversation = state.messages.slice(0, to);
  const messages = prefix
    ? conversation
    : conversation.filter(({ role }) => role !== 'system');
  if (prefix) messages.push({ role: 'system', text: COMPACTION_INSTRUCTIONS });
  messages.push({
    role: 'user',
    content: [{ kind: 'text', text: prompt }],
  });
  const tools = prefix?.tools ?? [];
  const limit = bound.config.maxOutputTokens;
  // Dropping tools and updates does not make the remaining history cheap.
  // The local estimate can miss most of a PDF or non-English text, so never
  // budget a slim request below the run's measured input.
  const budget = outputBudget(
    prefix
      ? input
      : Math.max(
          tokensBefore,
          estimateMessageTokens(messages) + COMPACTION_INSTRUCTIONS.length,
        ),
    {
      config: bound.config,
      maxOutputTokens: limit,
      textOnly: tools.length === 0,
    },
  );
  const skip = Effect.fnUntraced(function* (reason: string) {
    yield* logger.warn(
      `Compaction skipped (${reason}), keeping original messages`,
    );
    yield* finish({ state: 'skipped' });
    return yield* cell.current;
  });
  if (budget?.kind === 'overflow')
    return yield* skip(
      `the history to summarize is larger than the model's window`,
    );
  // Only declarations travel with the prefix. This call has no dispatch
  // step, no forced tool choice and no continuation over the retained tail.
  const summarized = yield* Effect.exit(
    (yield* ModelInvoker).call({
      mode: 'foreground',
      system: prefix ? prefix.system : COMPACTION_INSTRUCTIONS,
      messages,
      tools,
      maxOutputTokens: budget === null ? limit : budget.maxOutputTokens,
    }),
  );
  if (Exit.isFailure(summarized)) {
    if (Cause.hasInterrupts(summarized.cause)) {
      yield* finish({ state: 'cancelled' });
      return yield* Effect.interrupt;
    }
    yield* finish({ state: 'failed' });
    yield* logger.warn(
      `Compaction failed, continuing with original messages: ${toErrorMessage(summarized.cause)}`,
      { data: summarized.cause },
    );
    return yield* cell.current;
  }
  // No row carries the spend of a summary that is not used: say so.
  const unusable = (reason: string) =>
    skip(`${reason}; the request's spend is not in the run's usage`);
  const { turn } = summarized.value;
  // A refusal can be the finish reason or one part of a message that
  // otherwise ended normally. Neither can replace the original conversation.
  if (turn.finishReason !== 'stop') return yield* unusable(turn.finishReason);
  for (const part of turn.content) {
    if (part.kind === 'local-call') return yield* unusable('tool call');
    if (
      part.kind === 'message' &&
      part.content.some((piece) => piece.kind === 'refusal')
    )
      return yield* unusable('refusal');
  }
  const summary = turnText(turn).trim();
  if (!summary) return yield* unusable('empty summary');
  const compacted = yield* cell.append([
    {
      type: 'context.edit',
      aggregateId: runId,
      payload: {
        cause: 'compaction',
        trigger,
        range: { from, to },
        messages: [
          {
            role: 'user',
            kind: 'summary',
            content: [
              { kind: 'text', text: `${COMPACTION_SUMMARY_PREFIX}${summary}` },
            ],
          },
          ...retainedDeadline(state.messages, from, to),
        ],
        usage: summarized.value.usage,
      },
    },
  ]);
  // No count measures the edited view yet: what remains is its estimate,
  // the figure the context gauge then shows.
  if (unsummarized) yield* Ref.set(unsummarized, null);
  yield* completed(
    finish,
    tokensBefore,
    contextTokens(compacted),
    contextWindow,
  );
  return compacted;
});

/**
 * Apply the replacements the agent asked for (`RunState.contextEdits`),
 * no attempt open, each its own `context.edit` in the order the state holds
 * them, highest range first: each one's indices are those of the view its
 * response was sent with, which an edit above it leaves as they were. Each
 * edit takes its request off the state, so a resume applies the rest. The
 * tool checked each range against that view; the run history checks the
 * result again as it commits.
 */
export const agentEditsAtBoundary = Effect.fn('compaction.agentEdits')(
  function* (cell: RunCell, contextWindow: number) {
    const { runId, logger } = yield* AgentRun;
    const initial = yield* cell.current;
    return yield* Effect.reduce(
      initial.contextEdits,
      () => initial,
      Effect.fnUntraced(function* (state, { from, to, with: text }) {
        const finish = yield* startCompactionActivity(logger);
        const tokensBefore = contextTokens(state);
        const updated = yield* cell.append([
          {
            type: 'context.edit',
            aggregateId: runId,
            payload: {
              cause: 'edit',
              range: { from, to },
              messages: [
                agentReplacement(text),
                ...retainedDeadline(state.messages, from, to),
              ],
            },
          },
        ]);
        // The count after is the run's own after the edit (an estimate, as an
        // edit leaves no provider count for the new view), the figure the
        // context gauge then shows; the tool's `freed` stays the agent's.
        yield* completed(
          finish,
          tokensBefore,
          contextTokens(updated),
          contextWindow,
          to - from,
        );
        return updated;
      }),
    );
  },
);

/**
 * The compaction a request boundary may need, no attempt open: one a
 * `/compact` asked for (`asked`), else one when the history has reached
 * the threshold share of the run's window (none with the threshold off or
 * the window unknown; the setting is read at each check). The request waits
 * for the summary and goes out over the state this answers.
 */
export const compactAtBoundary = Effect.fn('compaction.atBoundary')(function* (
  cell: RunCell,
  asked: boolean,
  prefix: SummaryPrefix,
  /** The threshold summary that last came to nothing. That model's next
   *  waits until the view has grown by a tenth, or has shrunk. */
  unsummarized: Ref.Ref<Unsummarized | null>,
) {
  if (asked) return yield* compact(cell, 'user', prefix);
  const state = yield* cell.current;
  const percent = yield* Settings.get(
    yield* SessionRoots,
    MODEL_COMPACTION_THRESHOLD_SETTING,
  );
  const { contextWindow } = (yield* ScopedRef.get((yield* AgentRun).model))
    .config;
  const threshold =
    contextWindow > 0 ? Math.floor((percent / 100) * contextWindow) : 0;
  const tokens = contextTokens(state);
  const last = yield* Ref.get(unsummarized);
  if (
    threshold === 0 ||
    tokens <= threshold ||
    (last !== null &&
      last.modelId === state.modelId &&
      tokens >= last.tokens &&
      tokens < 1.1 * last.tokens)
  )
    return state;
  return yield* compact(
    cell,
    'context-limit',
    prefix,
    TAIL_SHARE * threshold,
    unsummarized,
  );
});

/**
 * After a request the window could not hold (`error`, the failure that ended
 * the turn): compact once per turn, on the binding now in force, and answer
 * with the state to send again, or null (the turn fails).
 */
export const compactAfterOverflow = Effect.fn('compaction.afterOverflow')(
  function* (cell: RunCell, error: ModelFailure) {
    const state = yield* cell.current;
    if (
      state.overflowCompacted ||
      error.source !== 'model' ||
      error.kind !== 'context-overflow'
    )
      return null;
    const compacted = yield* compact(cell, 'overflow', null);
    // Its edit is what marks the turn compacted: none landed without it.
    return compacted.overflowCompacted ? compacted : null;
  },
);
