/** Values and checks shared by the run state and the session view. */
import type { SessionRow } from '@shared/schemas';

/** A run's turn number never decreases, including across a resume. */
export const turnRegression = (previous: number, turn: number): string | null =>
  turn < previous ? `turn ${turn} is below ${previous}` : null;

/** A follow-up queued for the run and not yet consumed, as its row holds
 *  it; `at` is when it was queued, which a run's own note tells its reader. */
export type QueuedFollowUp = Pick<
  Extract<SessionRow, { type: 'followup.queued' }>,
  'followUpId' | 'content' | 'holdUntil' | 'commit' | 'at'
>;

/**
 * A record keyed by an id the state carries: call ids come from outside,
 * so the key `__proto__` is reachable. On a plain object it would
 * hit the inherited setter instead of creating an own entry, and an entry
 * absent from `Object.keys` is a barrier no reader ever sees. Null-prototype,
 * therefore, for every id-keyed record in either reader: one rule, no
 * per-key reasoning about which ids a provider can choose.
 */
export function byId<T>(
  entries: Iterable<readonly [string, T]>,
): Record<string, T> {
  const record: Record<string, T> = {};
  Reflect.setPrototypeOf(record, null);
  for (const [key, value] of entries) record[key] = value;
  return record;
}

/** A fresh null-prototype copy of an id-keyed record. */
export const copyById = <T>(
  record: Readonly<Record<string, T>>,
): Record<string, T> => byId(Object.entries(record));

/**
 * The containers copied while applying one batch of rows. A batch copies a
 * container the first time a row changes it and changes that copy in place
 * afterwards, so a batch costs one copy per container instead of one per
 * row, and nothing reachable from the state the batch started from is ever
 * written. Rebuilding a long run from nothing is one batch; without this,
 * copying its history, contents and call records once per row is quadratic.
 */
export type BatchCopies = WeakSet<object>;

/** `value` itself when this batch already copied it, else a copy the batch
 *  now owns. Without `copies` every change copies, one row at a time. */
export function ownCopy<T extends object, W extends T>(
  copies: BatchCopies | undefined,
  value: T,
  copy: (value: T) => W,
): W {
  // cast: only `copy` put a value in the set, so an owned value is a `W`.
  if (copies?.has(value) === true) return value as W;
  const fresh = copy(value);
  copies?.add(fresh);
  return fresh;
}
