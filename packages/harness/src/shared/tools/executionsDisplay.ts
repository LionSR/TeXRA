import { Predicate } from 'effect';

import { isRunId, type RunId } from '@shared/schemas';
import type { RunView } from '@shared/session/sessionView';

import {
  asString,
  asStringArray,
  EXECUTIONS_CURRENT_RUN,
  EXECUTIONS_DEFAULT_ACTION,
  EXECUTIONS_ROOT,
} from '@shared/toolUse';

/** The executions action a call is performing, defaulted when absent or blank. */
export function executionsAction(input: Record<string, unknown>): string {
  return (asString(input.action) ?? '').trim() || EXECUTIONS_DEFAULT_ACTION;
}

/** The `path` an executions call names, or `''` when it names none. */
export function executionsPath(input: Record<string, unknown>): string {
  return asString(input.path) ?? '';
}

/** A message one run sent another, as its `send` call names them. */
export interface SentMessage {
  /** The run it is addressed to. */
  readonly to: RunId;
  readonly text: string;
}

/** The message an executions `send` call carries, or undefined for any other
 *  action and for a call that names no run or no message. */
export function executionsMessage(
  input: Record<string, unknown>,
): SentMessage | undefined {
  const to = runTargetFromPath(input.path)?.id;
  const text = asString(input.message);
  return executionsAction(input) === 'send' && isRunId(to) && text
    ? { to, text }
    : undefined;
}

/** The SQL an executions `query` call carries, or undefined when it names none. */
export function executionsSql(
  input: Record<string, unknown>,
): string | undefined {
  return asString(input.sql);
}

/** The run a transcript can name when writing a row. */
export type RunLookup = (
  id: string,
  uid?: string,
) => Pick<RunView, 'label' | 'createdAt'> | undefined;

interface RunPathTarget {
  id: string;
  resourceSuffix: string;
}

function runTargetFromPath(path: unknown): RunPathTarget | undefined {
  const value = asString(path);
  if (value === undefined) return undefined;
  const [root, id, ...resource] = value.split('/').filter(Boolean);
  if (root !== EXECUTIONS_ROOT || id === undefined) return undefined;
  if (id === EXECUTIONS_CURRENT_RUN) return undefined;
  return {
    id,
    resourceSuffix: resource.length > 0 ? `/${resource.join('/')}` : '',
  };
}

/**
 * Build the identity-aware summary for an executions tool call.
 *
 * Returning `undefined` when none of the targets are known subagents is
 * deliberate: each host then keeps its existing background-process title.
 * Mixed waits substitute the known subagents while retaining opaque IDs for
 * process targets, so the summary still describes the complete wait set.
 */
export function executionsSubagentSummary(
  input: unknown,
  lookupRun: RunLookup,
): string | undefined {
  if (!Predicate.isObject(input)) return undefined;

  // The tool reads `ids` only when the path names no run. One that names the
  // caller (`current`) has no other run to show.
  const pathTarget = runTargetFromPath(input.path);
  const namesRun = executionsPath(input).split('/').filter(Boolean).length > 1;
  const targets: readonly RunPathTarget[] = namesRun
    ? pathTarget
      ? [pathTarget]
      : []
    : (asStringArray(input.ids) ?? [])
        .filter((id) => id.length > 0)
        .map((id) => ({ id, resourceSuffix: '' }));
  if (targets.length === 0) return undefined;

  let known = false;
  const displayTargets = targets.map(({ id, resourceSuffix }) => {
    const label = lookupRun(id)?.label.trim();
    if (label && label !== id) known = true;
    return `${label || id}${resourceSuffix}`;
  });
  if (!known) return undefined;
  return `${executionsAction(input)}: ${displayTargets.join(', ')}`;
}
