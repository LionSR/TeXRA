/**
 * The protocol-neutral rules of a stored continuation: which turn can anchor
 * one, the prefix an anchor covers after a turn, and whether an incoming
 * anchor still covers the turn's history. A protocol adds its own covered
 * count and request field.
 */
// Node imports
import { createHash, hash } from 'node:crypto';

// Third-party imports
import { Predicate } from 'effect';

// Local imports - canonical model contract
import { sameModelOrigin, type ModelOrigin } from '../protocol.js';
import type { ResolvedTurn, TurnResult } from '../turn.js';

/**
 * Sort the JSON tree before serialization. That leaves JSON.stringify its
 * native traversal, including array order and the numeric order of index
 * keys. A stored anchor's fingerprint depends on the exact bytes.
 */
function ordered(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(ordered);
  if (!Predicate.isObject(value)) return value;
  // A JSON key named __proto__ is data, never a prototype assignment.
  const sorted: Record<string, unknown> = Object.hasOwn(value, '__proto__')
    ? Object.create(null)
    : {};
  for (const key of Object.keys(value).toSorted())
    sorted[key] = ordered(value[key]);
  return sorted;
}

/** JSON text independent of object key order. */
export const sortedJson = (value: unknown): string =>
  JSON.stringify(ordered(value)) ?? 'null';

/** The exact JSON envelope hashed by each provider's continuation. */
function prefixText(
  domain: string,
  origin: ModelOrigin,
  system: string | undefined,
  messages: ResolvedTurn['messages'],
): string {
  return sortedJson([domain, origin, system ?? null, messages]);
}

/** A checked history and its digest, kept only for the request using it. */
export interface VerifiedPrefix {
  readonly messages: ResolvedTurn['messages'];
  readonly extend: (additional: ResolvedTurn['messages']) => string;
}

/**
 * The stored response the next request can extend, or null: a turn the
 * provider identified that ran to its end, a plain stop or a request for
 * tool calls. A turn cut short or refused is not one to build on.
 */
export const anchorResponseId = (result: TurnResult): string | null =>
  result.finishReason === 'stop' || result.finishReason === 'tool-calls'
    ? result.providerResponseId
    : null;

/** The turn's history and system input. */
type History = Pick<ResolvedTurn, 'messages' | 'system'>;

/**
 * Extend the checked prefix with the remaining messages and the answer.
 * A fresh request or a resumed observation starts from the whole history.
 */
export function anchoredPrefix(
  domain: string,
  origin: ModelOrigin,
  turn: History,
  content: Extract<
    ResolvedTurn['messages'][number],
    { readonly role: 'assistant' }
  >['content'],
  previous?: VerifiedPrefix,
) {
  const added = turn.messages.slice(previous?.messages.length ?? 0);
  added.push({ role: 'assistant', origin, content });
  return {
    added,
    coveredMessages: turn.messages.length + 1,
    prefixFingerprint: previous
      ? previous.extend(added)
      : hash('sha256', prefixText(domain, origin, turn.system, added), 'hex'),
  };
}

/**
 * The history's entries `continuation` covers, or undefined when it no
 * longer covers them: it must be the binding's own (`origin`), cover no more
 * entries than the history holds, and carry the fingerprint of exactly
 * those entries and the system input.
 */
export function coveredPrefix(
  domain: string,
  origin: ModelOrigin,
  turn: History,
  continuation: {
    readonly origin: ModelOrigin;
    readonly coveredMessages: number;
    readonly prefixFingerprint: string;
  },
): VerifiedPrefix | undefined {
  const fits = continuation.coveredMessages <= turn.messages.length;
  if (!fits || !sameModelOrigin(continuation.origin, origin)) return undefined;
  const messages = turn.messages.slice(0, continuation.coveredMessages);
  // Keep the verified SHA-256 state before the closing brackets of the
  // messages and their envelope. The reply then extends the sent history
  // without encoding those messages again.
  const text = prefixText(domain, origin, turn.system, messages);
  const digest = createHash('sha256').update(text.slice(0, -2));
  if (
    digest.copy().update(']]').digest('hex') !== continuation.prefixFingerprint
  )
    return undefined;
  return {
    messages,
    extend: (suffix: ResolvedTurn['messages']) =>
      digest
        .copy()
        .update(messages.length > 0 ? ',' : '')
        .update(sortedJson(suffix).slice(1))
        .update(']')
        .digest('hex'),
  };
}
