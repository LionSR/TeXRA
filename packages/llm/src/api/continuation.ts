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

type Messages = ResolvedTurn['messages'];

/** A checked prefix and its SHA-256 state before the closing brackets. */
export interface VerifiedPrefix {
  readonly messages: Messages;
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
  messages: Messages,
  previous?: VerifiedPrefix,
) {
  const saved = prefixes.get(turn.messages);
  const known = previous ?? saved;
  const key = sortedJson([domain, origin]);
  const prior =
    known?.domainAndOrigin === key &&
    known.system === turn.system &&
    known.messages.length <= messages.length
      ? known
      : undefined;
  const start = prior?.messages.length ?? 0;
  if (prior && start === messages.length) return prior;
  // Extend the canonical JSON array [domain, origin, system, messages].
  // A single digest can serve concurrent requests, so only update copies.
  const digest = prior
    ? prior.digest.copy()
    : createHash('sha256').update(
        sortedJson([domain, origin, turn.system ?? null, messages]).slice(
          0,
          -2,
        ),
      );
  if (prior)
    digest
      .update(start > 0 ? ',' : '')
      .update(sortedJson(messages.slice(start)).slice(1, -1));
  const result = {
    domainAndOrigin: key,
    system: turn.system,
    messages,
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
  previous?: VerifiedPrefix,
) {
  const added = turn.messages.slice(previous?.messages.length ?? 0);
  const reply = { role: 'assistant' as const, origin, content };
  added.push(reply);
  const { digest } = fingerprint(domain, origin, turn, turn.messages, previous);
  return {
    added,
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
  const prefix = fingerprint(domain, origin, turn, messages);
  return prefix.digest.copy().update(']]').digest('hex') ===
    continuation.prefixFingerprint
    ? prefix
    : undefined;
}
