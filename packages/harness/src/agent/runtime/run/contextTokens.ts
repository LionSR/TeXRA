/**
 * The one size compaction, the context gauge and the output budget use. A
 * provider count covers its request and reply, so only later inputs need an
 * estimate. Without that count, or after an edit, the estimate covers the whole
 * view.
 */
import type { HistoryMessage } from '@shared/schemas';
import { measureMessages } from '@shared/session/historyTurns';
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
 * The buffer covers tokenization differences and API framing; a reduction below
 * the floor is not worth taking.
 */
const TOKEN_SAFETY_BUFFER = 10;
const TOOL_USE_SAFETY_BUFFER = 2000;
const MIN_COMPLETION_TOKENS = 100;

/**
 * What the model's window leaves a request: an input that alone exceeds the
 * window is refused before it is billed (`overflow`); one leaving too little
 * room for the binding's output limit asks for a smaller output (`reduced`).
 * Null when the window is unknown or the request fits as it is.
 */
export function outputBudget(
  inputTokens: number,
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
  if (inputTokens > contextWindow) return { kind: 'overflow', inputTokens };
  const limit = bound.maxOutputTokens;
  if (limit === null || inputTokens + limit <= contextWindow) return null;
  const available = contextWindow - inputTokens;
  const buffered =
    available - (bound.textOnly ? TOKEN_SAFETY_BUFFER : TOOL_USE_SAFETY_BUFFER);
  const maxOutputTokens =
    buffered >= MIN_COMPLETION_TOKENS ? buffered : Math.max(1, available);
  return { kind: 'reduced', inputTokens, limit, maxOutputTokens };
}
