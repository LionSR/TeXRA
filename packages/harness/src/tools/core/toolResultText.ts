/**
 * The model-visible text of one tool result: the actionable fields of a
 * `ToolResult` as plain text (no JSON envelope), truncated head+tail past the
 * size cap, with the attachment summary its caller writes. Built from result
 * evidence, never from the runtime's whole mutation vocabulary.
 */
import type { ToolResult } from '@shared/schemas';
import { appendHead, elidedNote, headTail } from '@utils/text/appendTail';
import { formatCount } from '@utils/text/stringUtils';

/** Max character length for tool result text (200KB ~ 50-66k tokens). */
const MAX_TOOL_RESULT_TEXT_LENGTH = 200_000;

/**
 * Head and tail kept when a tool result exceeds the cap, rather than dropping
 * it wholesale. Head is small (just enough to name the invoked engine/file);
 * tail is large because build errors cluster at the end of long logs.
 */
export const TOOL_RESULT_TRUNCATION = Object.freeze({
  head: 4_000,
  tail: 50_000,
});

/**
 * `text` within the size cap: itself, or past the cap its head and tail
 * around an explicit elision marker. Head is small (enough to name the
 * invoked engine/file); tail is large because compiler and build errors
 * cluster at the end of long logs. Every result passes it as the model reads
 * it; a tool whose code the host did not write (`thirdPartyTool`) also has
 * it applied before its result is stored.
 */
export function capToolResultText(text: string): string {
  if (text.length <= MAX_TOOL_RESULT_TEXT_LENGTH) {
    return text;
  }

  const window = headTail(TOOL_RESULT_TRUNCATION);
  window.append(text);
  const { head, tail, elided } = window.read();

  const message =
    `Tool result too large: ${formatCount(text.length)} characters ` +
    `(limit: ${formatCount(MAX_TOOL_RESULT_TEXT_LENGTH)}). Showing the first ${formatCount(head.length)} ` +
    `and last ${formatCount(tail.length)} characters.\n\n` +
    `${head}\n\n${elidedNote(elided)}\n\n${tail}`;

  return message.length > MAX_TOOL_RESULT_TEXT_LENGTH
    ? appendHead('', message, MAX_TOOL_RESULT_TEXT_LENGTH)
    : message;
}

/** What a person wrote when they answered the call's request, as the model
 *  reads it. */
export const userFeedbackText = (instruction: string): string =>
  `User feedback: ${instruction}`;

/**
 * Format a tool result as plain text for the model. Priority: output, then
 * the user's feedback from approval, then the error of a failed
 * tool, then the summary as a fallback; the attachment summary last.
 */
export function formatToolResultAsText(
  result: ToolResult,
  attachmentSummary?: string,
): string {
  const textPieces: string[] = [];

  if (result.status === 'executed' && result.output?.trim()) {
    textPieces.push(result.output);
  }

  // A user's edit to an approved write reaches the model once, inside the
  // tool's own output (`appendApprovalDiffNote`); only feedback rides here.
  if (result.userInstruction) {
    textPieces.push(userFeedbackText(result.userInstruction));
  }

  if (result.status === 'error') {
    textPieces.push(result.error);
  } else if (textPieces.length === 0 && result.summary) {
    textPieces.push(result.summary);
  }

  if (attachmentSummary) {
    textPieces.push(attachmentSummary);
  }

  // 'OK' fallback is defensive: it triggers only if a tool sets no output,
  // summary, error, userInstruction, or attachmentSummary.
  const combined = textPieces.join('\n\n') || 'OK';

  return capToolResultText(combined);
}
