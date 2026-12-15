/**
 * Derives a one-line preview of a tool call's `input`, for use as a
 * header/summary fallback before the tool's own `summary` output exists
 * (e.g. while it is still in progress), shared by every host that renders
 * tool calls. It is the one tool-name-to-preview-field mapping, so every
 * host previews the same field of an in-flight call.
 */

import { Predicate } from 'effect';

import { EXECUTIONS_TOOL_NAME } from '@shared/schemas';

import { executionsAction } from './executionsDisplay';
import { normalizeToolName } from './toolDisplayName';
import { toolDisplayKind } from './toolKind';

function executionsInputPreview(input: Record<string, unknown>): string {
  const action = executionsAction(input);
  if (action === 'query' && typeof input.sql === 'string') {
    return `query: ${input.sql}`;
  }
  const path = typeof input.path === 'string' ? input.path : '';
  return `${action} ${path}`.trim();
}

/** Preview field for tools whose most useful "what is this call doing" text
 *  lives under one specific input key. */
const TOOL_PREVIEW_INPUT_KEY: Readonly<Record<string, string>> = {
  bash: 'command',
  subagent: 'label',
  program: 'name',
};

/** Input keys that name what a call is acting on, for tools with no entry of
 *  their own. Scanned in order, so a call carrying both a command and a path
 *  is described by the command. */
const GENERIC_PREVIEW_INPUT_KEYS: readonly string[] = [
  'command',
  'code',
  'path',
  'file_path',
  'query',
  'url',
  'prompt',
];

/** The title a script call gives itself; absent or empty, it has none. */
export const scriptTitle = (input: {
  readonly title?: unknown;
}): string | undefined =>
  typeof input.title === 'string' && input.title.length > 0
    ? input.title
    : undefined;

/** Derive a one-line preview of `input` for the named tool. The name is
 *  normalized here (`claude:Bash` -> `bash`), so hosts pass whatever name the
 *  log carries. Falls back to a generic scan of the keys that name a call's
 *  target, and returns `''` only when the input names nothing, never a raw
 *  `JSON.stringify` of the whole input. */
export function deriveToolInputPreview(
  toolName: string,
  input: unknown,
): string {
  if (!Predicate.isObject(input)) return '';
  const name = normalizeToolName(toolName);
  if (name === EXECUTIONS_TOOL_NAME) return executionsInputPreview(input);
  // A script is named by its title; its source is the card's code section.
  // One with no title has no preview: its header is the tool's name alone.
  if (toolDisplayKind(name) === 'script') return scriptTitle(input) ?? '';
  const key = TOOL_PREVIEW_INPUT_KEY[name];
  if (key) {
    const value = input[key];
    if (typeof value === 'string' && value) return value;
  }
  for (const generic of GENERIC_PREVIEW_INPUT_KEYS) {
    const value = input[generic];
    if (typeof value === 'string' && value) return value;
  }
  return '';
}
