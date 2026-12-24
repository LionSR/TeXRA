/**
 * The protocol-neutral rules of a stored continuation: which turn can anchor
 * one, the prefix an anchor covers after a turn, and whether an incoming
 * anchor still covers the turn's history. A protocol adds its own covered
 * count and request field.
 */
// Node imports
import { createHash, type Hash } from 'node:crypto';

// Third-party imports
import { Predicate } from 'effect';

// Local imports - canonical model contract
import { sameModelOrigin, type ModelOrigin } from '../protocol.js';
import type { ResolvedTurn, TurnResult } from '../turn.js';

/**
 * Sort the JSON tree before serialization, reading each value through its
 * `toJSON` as JSON.stringify would (a Date is its ISO text). That leaves
 * JSON.stringify its native traversal, including array order and the
 * numeric order of index keys. A stored anchor's fingerprint depends on the
 * exact bytes.
 */
function ordered(input: unknown, key: string): unknown {
  const value: unknown =
    Predicate.hasProperty(input, 'toJSON') && Predicate.isFunction(input.toJSON)
      ? input.toJSON(key)
      : input;
  if (Array.isArray(value))
    return value.map((item: unknown, index) => ordered(item, String(index)));
  if (!Predicate.isObject(value)) return value;
  // A JSON key named __proto__ is data, never a prototype assignment.
  const sorted: Record<string, unknown> = Object.hasOwn(value, '__proto__')
    ? Object.create(null)
    : {};
  // JSON.stringify omits a function field; copied, a `toJSON` one would run
  // a second time as the copy's hook.
  for (const field of Object.keys(value).toSorted())
    if (!Predicate.isFunction(value[field]))
      sorted[field] = ordered(value[field], field);
  return sorted;
}

/** JSON text independent of object key order. */
export const sortedJson = (value: unknown): string =>
  JSON.stringify(ordered(value, '')) ?? 'null';

type Messages = ResolvedTurn['messages'];

/** A checked prefix and its SHA-256 state before the closing brackets. */
export interface VerifiedPrefix {
  readonly length: number;
  readonly domainAndOrigin: string;
  readonly system: string | undefined;
  readonly digest: Hash;
}

// Only the decoder registers immutable messages. A restored request still
// verifies its entire covered prefix and uses that work for the answer.
const prefixes = new WeakMap<Messages, VerifiedPrefix | null>();

/** Register a decoded history and the digest of its shared prefix. */
export function carryPrefix(messages: Messages, previous?: Messages) {
  prefixes.set(messages, previous ? (prefixes.get(previous) ?? null) : null);
}

function fingerprint(
  domain: string,
  origin: ModelOrigin,
  turn: History,
  length: number,
  previous?: VerifiedPrefix,
) {
  const saved = prefixes.get(turn.messages);
  const known = previous ?? saved;
  const key = sortedJson([domain, origin]);
  const prior =
    known?.domainAndOrigin === key &&
    known.system === turn.system &&
    known.length <= length
      ? known
      : undefined;
  const start = prior?.length ?? 0;
  if (prior && start === length) return prior;
  // Extend the canonical JSON array [domain, origin, system, messages].
  // The key already holds its first two entries. Serialize the system text
  // separately so a Unicode prompt need not widen a long ASCII history.
  const digest = prior
    ? prior.digest.copy().update(start > 0 ? ',' : '')
    : createHash('sha256').update(
        `${key.slice(0, -1)},${sortedJson(turn.system)},[`,
      );
  const added: unknown[] = [];
  for (let i = start; i < length; ++i)
    added.push(ordered(turn.messages[i], String(i - start)));
  digest.update(JSON.stringify(added).slice(1, -1));
  const result = {
    domainAndOrigin: key,
    system: turn.system,
    length,
    digest,
  };
  if (saved !== undefined) prefixes.set(turn.messages, result);
  return result;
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
  previous: VerifiedPrefix | undefined,
) {
  const reply = { role: 'assistant' as const, origin, content };
  const { digest } = fingerprint(
    domain,
    origin,
    turn,
    turn.messages.length,
    previous,
  );
  return {
    reply,
    coveredMessages: turn.messages.length + 1,
    prefixFingerprint: digest
      .copy()
      .update(turn.messages.length > 0 ? ',' : '')
      .update(sortedJson(reply))
      .update(']]')
      .digest('hex'),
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
  turn: ResolvedTurn,
  continuation: {
    readonly origin: ModelOrigin;
    readonly coveredMessages: number;
    readonly prefixFingerprint: string;
  },
): VerifiedPrefix | undefined {
  const fits = continuation.coveredMessages <= turn.messages.length;
  if (!fits || !sameModelOrigin(continuation.origin, turn)) return undefined;
  const prefix = fingerprint(
    domain,
    origin,
    turn,
    continuation.coveredMessages,
  );
  return prefix.digest.copy().update(']]').digest('hex') ===
    continuation.prefixFingerprint
    ? prefix
    : undefined;
}
