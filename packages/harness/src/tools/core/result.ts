// Shared ToolResult builders for the two dominant shapes, so call sites read
// as intent ("executed with this output") rather than object-literal
// boilerplate. Use these instead of hand-building a literal whenever the
// result carries only `output` and an optional `summary`; a result that also
// carries `diagnostics`, `files`, `edits`, `endTurn`, … stays an explicit
// literal, since those fields are the point of the call site.

import { Schema } from 'effect';

import type { ToolResult } from '@shared/schemas';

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
 * cannot fail the tool's Effect with a `ToolError` (the usual way, which
 * `defineTool` turns into the call's error): typically a caller that must keep
 * running after reporting a partial per-item error. Prefer failing with
 * `ToolError` whenever the call site can.
 */
export function errorResult(
  error: string,
  extra?: Omit<Extract<ToolResult, { status: 'error' }>, 'status' | 'error'>,
): Extract<ToolResult, { status: 'error' }> {
  return { status: 'error', error, ...extra };
}
