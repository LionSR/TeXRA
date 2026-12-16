/**
 * Compaction, the context gauge and the output budget use the same size.
 * The run measures each message as it enters the history. A provider count
 * covers its request and reply, so only later inputs need an estimate.
 * Without that count, or after an edit, the estimate covers the whole view.
 */
import {
  measureMessages,
  type HistoryMessage,
} from '@shared/session/historyTurns';
import type { RunState } from '@shared/session/runState';
import type { BoundModel } from '../modelAccess/ModelAccess';

/** An estimate for a slice, rounded once across message boundaries. */
export function estimateMessageTokens(
  messages: readonly HistoryMessage[],
): number {
  return Math.ceil(measureMessages(messages).total);
}

/** The provider's count includes its answer. Until delivery the answer
 *  and its tool results have yet to enter the history. */
export function contextTokens(state: RunState): number {
  const { reportedTokens, messageStats } = state;
  if (reportedTokens === null) return Math.ceil(messageStats.total);
  return (
    reportedTokens +
    (state.pendingResponse === null
      ? Math.ceil(messageStats.afterAssistant)
      : 0)
  );
}

/**
 * The output-budget preflight's constants: the buffer covers tokenization
 * differences and API framing, and a reduction below the floor is not worth
 * taking.
 */
const TOKEN_SAFETY_BUFFER = 10;
const TOOL_USE_SAFETY_BUFFER = 2000;
const MIN_COMPLETION_TOKENS = 100;

/** The output budget that fits in what the input leaves of the window. */
function reducedOutputBudget(available: number, buffer: number): number {
  if (available <= 0) return 1;
  const buffered = available - buffer;
  return buffered >= MIN_COMPLETION_TOKENS ? buffered : available;
}

/**
 * What the model's window leaves a request, from the run's context size: an
 * input that alone exceeds the window is refused before it is billed
 * (`overflow`); one leaving too little room for the binding's output limit
 * asks for a smaller output (`reduced`) rather than let the provider reject
 * it. Null when the window is unknown or the request fits as it is.
 */
export function outputBudget(
  state: RunState,
  bound: Pick<BoundModel, 'config' | 'maxOutputTokens' | 'textOnly'>,
):
  | { readonly kind: 'overflow'; readonly inputTokens: number }
  | {
      readonly kind: 'reduced';
      readonly inputTokens: number;
      readonly limit: number;
      readonly maxOutputTokens: number;
    }
  | null {
  const { contextWindow } = bound.config;
  if (contextWindow <= 0) return null;
  const inputTokens = contextTokens(state);
  if (inputTokens > contextWindow) return { kind: 'overflow', inputTokens };
  const limit = bound.maxOutputTokens;
  if (limit === null || inputTokens + limit <= contextWindow) return null;
  const maxOutputTokens = reducedOutputBudget(
    contextWindow - inputTokens,
    bound.textOnly ? TOKEN_SAFETY_BUFFER : TOOL_USE_SAFETY_BUFFER,
  );
  return { kind: 'reduced', inputTokens, limit, maxOutputTokens };
}
