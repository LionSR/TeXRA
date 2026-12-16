// Third-party imports
import { HashMap } from 'effect';

// Local imports - session
import { ancestorRuns } from '@texra-ai/worldline/schemas';
import type { RunView, SessionListing } from '@texra-ai/worldline/schemas';

/** Finished scripts alone leave no rows in Activity. */
export const hasDesktopChildren = (run: RunView): boolean =>
  run.rollup.kinds.agent > 0 || run.rollup.open > 0;

/** A desktop conversation owns work started through scripts as well as
 * its direct children. Only an agent starts another level in the tree. */
export function* desktopChildren(
  view: SessionListing,
  parent: RunView,
): Generator<RunView, void> {
  if (!hasDesktopChildren(parent)) return;
  for (const id of parent.childIds) {
    const child = HashMap.getUnsafe(view.runs, id);
    if (child.identity.kind === 'agent') {
      yield child;
    } else {
      if (child.outcome === null) yield child;
      yield* desktopChildren(view, child);
    }
  }
}

/** The conversations above a run, nearest first. */
export function* agentAncestors(view: SessionListing, run: RunView) {
  for (const parent of ancestorRuns(view, run))
    if (parent.identity.kind === 'agent') yield parent;
}
