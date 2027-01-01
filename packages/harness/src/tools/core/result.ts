// Builders for the two common `ToolResult` shapes. A result that also carries
// `diagnostics`, `files`, `edits`, `endTurn`, … is a literal at its call site.

import { Effect, Schema } from 'effect';

import { logFailure } from '@logger/effectLog';
import { ToolError, type ToolResult } from '@shared/schemas';
import { toErrorMessage } from '@utils/errors/errorMessage';

/**
 * What a tool's `execute` answers: an error, or an executed result whose
 * `value`, when it carries one, is `V`, the JSON encoded type of the tool's
 * `returns` schema.
 */
export type ToolAnswer<V extends Schema.Json = Schema.Json> =
  | Extract<ToolResult, { status: 'error' }>
  | (Omit<Extract<ToolResult, { status: 'executed' }>, 'value'> & {
      readonly value?: V;
    });

/**
 * What a script's call of a tool resolves to when the result carries no
 * `value`: its `output` and `summary`.
 */
export const ToolOutputSchema = Schema.Struct({
  output: Schema.String,
  summary: Schema.optionalKey(Schema.String),
});

export function executed(
  output: string,
  summary?: string,
): Omit<Extract<ToolResult, { status: 'executed' }>, 'value'> {
  return {
    status: 'executed',
    output,
    ...(summary !== undefined && { summary }),
  };
}

/**
 * For call sites that must keep running after a partial, per-item error; any
 * other fails with a `ToolError`, which the dispatch turns into the call's
 * error ({@link failedCall}).
 */
export function errorResult(
  error: string,
  extra?: Omit<Extract<ToolResult, { status: 'error' }>, 'status' | 'error'>,
): Extract<ToolResult, { status: 'error' }> {
  return { status: 'error', error, ...extra };
}

/**
 * The error result of a call that failed with `error`, after `prefix` (what
 * names the call): the one wording of a failed call.
 */
export const failedCall = (
  prefix: string,
  error: unknown,
): Extract<ToolResult, { status: 'error' }> =>
  errorResult(
    error instanceof Schema.SchemaError
      ? `${prefix}Invalid parameters:\n${error.message}`
      : `${prefix}${toErrorMessage(error)}`,
    error instanceof ToolError && error.summary !== undefined
      ? { summary: error.summary }
      : undefined,
  );

/**
 * Log `defect`, what a call of the tool `what` names died with, as that tool's
 * crash: a bug the model reads only as a failed call. A `ToolError` is the
 * tool's own failure, not a crash.
 */
export const logCrash = (what: string, defect: unknown): Effect.Effect<void> =>
  defect instanceof ToolError
    ? Effect.void
    : logFailure('tools', `${what} crashed`)(defect);
