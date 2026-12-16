// Third-party imports
import { HashMap } from 'effect';

// Local imports - session
import { isLive, runViewOf } from '@texra-ai/worldline/schemas';
import type { RunView, SessionView } from '@texra-ai/worldline/schemas';

/** Finished scripts alone leave no rows in Activity. */
export const hasDesktopChildren = (run: RunView): boolean =>
  run.rollup.kinds.agent > 0 || run.rollup.running > 0;

/** A desktop conversation owns work started through scripts as well as
 * its direct children. Only an agent starts another level in the tree. */
export function* desktopChildren(
  view: SessionView,
  parent: RunView,
): Generator<RunView, void> {
  if (!hasDesktopChildren(parent)) return;
  for (const id of parent.childIds) {
    const child = HashMap.getUnsafe(view.runs, id);
    if (child.identity.kind === 'agent') {
      yield child;
    } else {
      if (isLive(child)) yield child;
      yield* desktopChildren(view, child);
    }
  }
}

/** The conversations above a run, in root-first order. */
export const agentAncestors = (view: SessionView, run: RunView) =>
  run.ancestors.filter(
    ({ id }) => runViewOf(view, id)?.identity.kind === 'agent',
  );
