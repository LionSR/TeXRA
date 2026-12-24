// Host-neutral normalization for tool cards.
//
// The progress view and the CLI TUI read the same tool card
// (`ToolCallLog`) off a transcript row: this module derives the texts a card
// states and its output, once, so hosts don't drift.

import {
  Array as Arr,
  Number as Num,
  Predicate,
  Record as EffectRecord,
} from 'effect';

import type { ToolCallLog } from '@shared/schemas';
import { stringifyPayload } from '@shared/transcript/transcriptText';

function trimmed(value: string | undefined): string {
  return value?.trim() ?? '';
}

/** Fields of a tool result that are its metadata, not its output: each is
 *  shown on its own (the header summary, the error, the user's instruction)
 *  or deliberately not shown (diagnostics). */
export const TOOL_RESULT_METADATA_FIELDS: ReadonlySet<string> = new Set([
  'summary',
  'error',
  'diagnostics',
  'userInstruction',
]);

/** A tool's output as text: an empty object shows no output section. */
function formatOutputText(content: unknown): string {
  if (Predicate.isObject(content) && EffectRecord.isEmptyRecord(content))
    return '';
  return stringifyPayload(content).text.full;
}

/** The texts a call states beside its output, trimmed: from its stored
 *  result when it has one, else from what its tool stated; only a stored
 *  result carries the user's instruction. A call the user rejected or
 *  redirected leads with no error: the error is their own. */
export function toolCallTexts(log: ToolCallLog): {
  errorText: string;
  userInstructionText: string;
  headerSummary: string;
} {
  const { result } = log;
  const summaryText = trimmed(result ? result.summary : log.summary);
  const errorText = trimmed(
    result ? (result.status === 'error' ? result.error : undefined) : log.error,
  );
  const userInstructionText = trimmed(result?.userInstruction);
  return {
    errorText,
    userInstructionText,
    headerSummary: summaryText || (userInstructionText ? '' : errorText),
  };
}

/** A call's output: `parsed` as its structured sections read it (MCP
 *  content blocks, edit start lines, per-file line changes), the stored
 *  result's fields when it has one, and `text` as the output block shows it. */
export function toolCallOutput(log: ToolCallLog): {
  parsed: unknown;
  text: string;
} {
  const { result } = log;
  if (result === undefined)
    return { parsed: log.output, text: formatOutputText(log.output) };

  const fields: Readonly<Record<string, unknown>> = result;
  const parsed = EffectRecord.filter(
    fields,
    (value, field) => field !== 'status' && value !== undefined,
  );
  const output =
    result.status === 'executed' && result.output !== undefined
      ? result.output
      : EffectRecord.filter(
          parsed,
          (_, field) => !TOOL_RESULT_METADATA_FIELDS.has(field),
        );
  return { parsed, text: formatOutputText(output) };
}

// ============================================================================
// Shared tool limits
// ============================================================================
//
// Shared between the tool implementations and the transcript's tool row
// model, which states a running call's limit (`ToolRowModel.timeoutMs`), so
// the displayed limit always matches what the tool actually enforces.

/** Default `bash` tool timeout (ms) when the model omits `timeout`. */
export const BASH_TOOL_DEFAULT_TIMEOUT_MS = 120_000;

/**
 * The lines a stored file-viewing call asked for (its `range`: `read_file`'s
 * and the executions tool's), read from its input as the
 * model wrote it: `{start, end}` or `[start, end]`, either end possibly
 * absent.
 */
export function lineRangeOf(value: unknown): {
  readonly start?: number;
  readonly end?: number;
} {
  const [start, end] = Arr.isArray(value)
    ? value
    : Predicate.isObject(value)
      ? [value.start, value.end]
      : [];
  return {
    ...(typeof start === 'number' ? { start } : {}),
    ...(typeof end === 'number' ? { end } : {}),
  };
}

/**
 * A tool input is untyped (`unknown`, as the model wrote it), so every surface
 * that reads one of its fields first narrows the value. These are the three
 * narrowings every transcript and preview module needs, owned here so none
 * writes its own `typeof` read.
 */

/** A string field as the model wrote it, or undefined when absent or not a
 *  string. `''` is a present value. */
export const asString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/** A string field with content, or undefined when absent, not a string, or
 *  empty. */
export const asNonEmptyString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/** A string-array field, keeping only its string entries, or undefined when
 *  absent or not an array. */
export const asStringArray = (value: unknown): readonly string[] | undefined =>
  Array.isArray(value) ? value.filter(Predicate.isString) : undefined;

/** The `executions` action a call that names none performs. */
export const EXECUTIONS_DEFAULT_ACTION = 'view';

/** The first segment of every path the `executions` tool serves. */
export const EXECUTIONS_ROOT = 'executions';

/** An `executions` path: its root, or a path below it. */
export type ExecutionsPath = `/${typeof EXECUTIONS_ROOT}${'' | `/${string}`}`;

/** The `{id}` an `executions` path names the calling run by. */
export const EXECUTIONS_CURRENT_RUN = 'current';

/** Default `executions wait` timeout (seconds) when the model omits `timeout`. */
export const EXECUTIONS_WAIT_DEFAULT_TIMEOUT_SECONDS = 300;

/** Minimum `executions wait` timeout (seconds). */
export const EXECUTIONS_WAIT_MIN_TIMEOUT_SECONDS = 60;

/** Maximum `executions wait` timeout (seconds). */
export const EXECUTIONS_WAIT_MAX_TIMEOUT_SECONDS = 1800;

/**
 * The `executions wait` timeout the tool honours, in seconds: `timeout`
 * clamped to [{@link EXECUTIONS_WAIT_MIN_TIMEOUT_SECONDS},
 * {@link EXECUTIONS_WAIT_MAX_TIMEOUT_SECONDS}], or
 * {@link EXECUTIONS_WAIT_DEFAULT_TIMEOUT_SECONDS} when it is not a finite
 * number.
 */
export function executionsWaitTimeoutSeconds(timeout: unknown): number {
  return typeof timeout === 'number' && Number.isFinite(timeout)
    ? Num.clamp(timeout, {
        minimum: EXECUTIONS_WAIT_MIN_TIMEOUT_SECONDS,
        maximum: EXECUTIONS_WAIT_MAX_TIMEOUT_SECONDS,
      })
    : EXECUTIONS_WAIT_DEFAULT_TIMEOUT_SECONDS;
}
