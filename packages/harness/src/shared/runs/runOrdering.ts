// Third-party imports
import { Order } from 'effect';

/**
 * The order every listing of one session's runs uses: newest first by commit
 * order (`createdAt`, never the wall clock), ties broken by id.
 */
export function compareByNewestCreationTime(
  a: { readonly id: string; readonly createdAt: number },
  b: { readonly id: string; readonly createdAt: number },
): number {
  return b.createdAt - a.createdAt || Order.String(a.id, b.id);
}
