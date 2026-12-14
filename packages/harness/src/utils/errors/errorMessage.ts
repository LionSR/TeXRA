// Third-party imports
import { Predicate } from 'effect';

import { raisedBy } from '@logger/formatLogData';
import { truncateWithEllipsis } from '@utils/text/stringUtils';

// Every reader of an `unknown` failure below starts from `raisedBy`, so a
// caller holding a `Cause` passes it as is.

/** `err` followed by its `cause` chain, outermost first; a `Cause` reads as
 *  the error it raised; an
 *  `AggregateError`'s `errors` follow it before its cause, and an error
 *  whose `reason` carries the cause (a `PlatformError`, a `SqlError`) is
 *  followed by that cause. Shared traversal for messages and for
 *  predicates whose fact may sit at any depth of a wrapped error. */
export function causeChain(err: unknown): unknown[] {
  // Ad-hoc wrapping can produce circular causes (err.cause === err); guard so
  // a lookup in an error path cannot itself hang the process.
  const chain: unknown[] = [];
  const seen = new Set<unknown>();
  const visit = (current: unknown): void => {
    if (!Predicate.isObjectOrArray(current) || seen.has(current)) return;
    seen.add(current);
    chain.push(current);
    if (current instanceof AggregateError)
      for (const error of current.errors) visit(error);
    if ('cause' in current) visit(current.cause);
    if (
      'reason' in current &&
      Predicate.isObjectOrArray(current.reason) &&
      'cause' in current.reason
    )
      visit(current.reason.cause);
  };
  visit(raisedBy(err));
  return chain;
}

/**
 * A `PlatformError` over a system error: its message only restates that
 * error's (the Node error already names the path and the reason) behind the
 * service's tag and method, so the message keeps the error and drops the
 * wrapper. One without a cause keeps its own words, and so does a
 * `BadArgument`, whose description is the caller's own.
 */
const restatesItsCause = (node: unknown): boolean =>
  Predicate.isTagged(node, 'PlatformError') &&
  Predicate.hasProperty(node, 'reason') &&
  !Predicate.isTagged(node.reason, 'BadArgument') &&
  Predicate.hasProperty(node.reason, 'cause') &&
  node.reason.cause instanceof Error;

/**
 * Normalize any thrown value into a user-friendly error message string: the
 * error's own message, then the messages down its `cause` chain (and an
 * `AggregateError`'s members), each once, joined with `: `. A wrapper
 * whose sentence already embeds its cause's message adds nothing, and a
 * wrapper with a fixed sentence no longer hides the failure under it.
 * An error that carries no words at all (an `HttpBodyError` has a reason
 * and a cause but no message) reads as its tag or name, so the answer is
 * never empty.
 */
export function toErrorMessage(err: unknown): string {
  const nodes = causeChain(err);
  if (nodes.length === 0) return nameOf(raisedBy(err));
  const messages = nodes
    .filter((node) => !restatesItsCause(node))
    .map((node) => (node instanceof Error ? node.message : String(node)))
    .filter((message) => message.trim() !== '');
  // A message another one embeds adds nothing; of two equal ones the first
  // stays. Judged against the whole chain, so what is kept is final.
  if (messages.length === 0) return nameOf(nodes[0]);
  const parts = messages.filter(
    (message, i) =>
      !messages.some(
        (other, j) =>
          j !== i && other.includes(message) && (other !== message || j < i),
      ),
  );
  // A sentence ends where the next part explains it, not with its own stop
  // (one stop: an ellipsis stays).
  return parts
    .map((part, i) =>
      i < parts.length - 1 ? part.replace(/(?<![.:])[.:]$/, '') : part,
    )
    .join(': ');
}

/** What a wordless error is called: its tag, its class name, or itself;
 *  a thrown empty string is an `Error`. */
function nameOf(node: unknown): string {
  if (Predicate.hasProperty(node, '_tag') && typeof node._tag === 'string')
    return node._tag;
  const name = node instanceof Error ? node.name : String(node);
  return name.trim() === '' ? 'Error' : name;
}

const MAX_ERROR_LENGTH = 500;

/** Format an error with a prefix for logging or user messages. */
export function formatError(prefix: string, err: unknown): string {
  const detail = truncateWithEllipsis(toErrorMessage(err), MAX_ERROR_LENGTH);
  return `${prefix}: ${detail}`;
}

/** Coerce any thrown value, or the `Cause` of a failed Effect, to an Error
 *  instance. */
export function ensureError(err: unknown): Error {
  const raised = raisedBy(err);
  return raised instanceof Error ? raised : new Error(toErrorMessage(raised));
}
