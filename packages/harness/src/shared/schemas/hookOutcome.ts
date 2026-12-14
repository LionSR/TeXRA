/**
 * The hook events the harness runs, and what one invocation of an installed
 * plugin's Claude Code hook said: kept in memory for the point it ran at,
 * never written, as Codex and opencode keep hook results.
 */
import { Schema } from 'effect';

/** The hook events the harness runs; a plugin's hook on any other event of
 *  the reference is reported as unsupported and never run. */
export const SUPPORTED_HOOK_EVENTS = Object.freeze([
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'Stop',
  'SubagentStop',
] as const);
const HookEventSchema = Schema.Literals(SUPPORTED_HOOK_EVENTS);
/** A hook event the harness runs ({@link SUPPORTED_HOOK_EVENTS}). */
export type HookEvent = typeof HookEventSchema.Type;

/** How a hook invocation ended: `blocked` is exit code 2, `failed` any other
 *  non-zero exit whose output did not decide, `malformed` output that failed
 *  to parse or validate, `unstartable` a process that never ran. */
export type HookStatus =
  | 'ok'
  | 'blocked'
  | 'failed'
  | 'timeout'
  | 'malformed'
  | 'unstartable';

/** What one hook invocation said, for the point it ran at. */
export interface HookOutcome {
  readonly event: HookEvent;
  /** The contributing installed plugin's id (`plugin:<name>`). */
  readonly plugin: string;
  /** What a `PreToolUse` hook said about the call: null when it gave no
   *  answer (or `defer`), as every other event's hook does. */
  readonly decision: 'allow' | 'deny' | 'ask' | null;
  /** Why, as the model reads a denial and a person reads a question. */
  readonly reason: string | null;
  /** The call's input as a `PreToolUse` hook rewrote it. */
  readonly updatedInput: typeof Schema.JsonObject.Type | null;
  /** Text the model reads beside the prompt or the tool result; for a
   *  stop, the instruction its block continues the run with. */
  readonly context: string | null;
  /** What the hook asked for that v1 parses and does not act on. */
  readonly ignored: readonly string[];
}
