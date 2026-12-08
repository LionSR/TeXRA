// Shared ToolResult builders for the two dominant shapes, so call sites read
// as intent ("executed with this output") rather than object-literal
// boilerplate. Use these instead of hand-building a literal whenever the
// result carries only `output` and an optional `summary`; a result that also
// carries `diagnostics`, `files`, `edits`, `endTurn`, … stays an explicit
// literal, since those fields are the point of the call site.

import { Effect, Schema } from 'effect';

import { logFailure } from '@logger/effectLog';
import { ToolError, type ToolResult } from '@shared/schemas';
import { toErrorMessage } from '@utils/errors/errorMessage';

/**
 * What a tool's `execute` answers: an error, or an executed result whose
 * `value`, when it carries one, is `V`, the JSON encoded type of the tool's
 * `returns` schema (any JSON for a tool without one).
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

/** Build a `status: 'executed'` result. `summary` is omitted when not given,
 * matching the many call sites that only ever set `output`. */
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
 * Build a `status: 'error'` result literal. Reserved for call sites that
 * cannot fail the tool's Effect with a `ToolError` (the usual way, which the
 * run loop's dispatch turns into the call's error, {@link failedCall}):
 * typically a caller that must keep running after reporting a partial
 * per-item error. Prefer failing with `ToolError` whenever the call site can.
 */
export function errorResult(
  error: string,
  extra?: Omit<Extract<ToolResult, { status: 'error' }>, 'status' | 'error'>,
): Extract<ToolResult, { status: 'error' }> {
  return { status: 'error', error, ...extra };
}

/**
 * The error result of a call that failed with `error`, after `prefix` (what
 * names the call): a schema failure as `Invalid parameters:` and its issue
 * tree, anything else by its message, with a `ToolError`'s summary. The one
 * wording of a failed call: the run loop's dispatch writes it for every tool,
 * and the native-plugin host for its plugins' tools.
 */
export const failedCall = (
  prefix: string,
  error: unknown,
): Extract<ToolResult, { status: 'error' }> =>
  errorResult(
    error instanceof Schema.SchemaError
      ? `${prefix}Invalid parameters:\n${error.message}`
      : `${prefix}${toErrorMessage(error).trim() || 'Tool run failed.'}`,
    error instanceof ToolError && error.summary !== undefined
      ? { summary: error.summary }
      : undefined,
  );

/**
 * Log `defect`, what a call of the tool `what` names died with, as that
 * tool's crash: a bug the model reads only as a failed call, so the log
 * keeps its cause. A `ToolError` is the tool's own failure, not a crash.
 * Written once per call, by whoever turns the defect into the call's error
 * text ({@link failedCall}): the run loop's dispatch, or the native-plugin
 * host for its plugins' tools.
 */
export const logCrash = (what: string, defect: unknown): Effect.Effect<void> =>
  defect instanceof ToolError
    ? Effect.void
    : logFailure('tools', `${what} crashed`)(defect);
