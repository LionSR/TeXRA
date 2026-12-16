// Local imports - session
import {
  changedRunIds,
  inRunTree,
  runViewOf,
  type RunId,
  type SessionListing,
} from '@texra-ai/worldline/schemas';

/** Whether a descendant's summary may have changed. A missed batch
 * or a change to the tree requires reading the whole branch again. */
export function childrenChanged(
  previous: SessionListing,
  view: SessionListing,
  owner: RunId,
): boolean {
  if (previous.runs === view.runs) return false;
  const changes = changedRunIds(previous, view);
  if (!changes) return true;
  for (const id of changes)
    if (id !== owner && inRunTree(view, runViewOf(view, id), owner))
      return true;
  return false;
}
