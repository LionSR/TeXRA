import {
  runViewOf,
  type RunId,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import { HashMap } from 'effect';

/** Keep the live transcript, but leave commands and approval prompts with
 * the window or terminal that controls the conversation. */
export function clientView(
  view: SessionView,
  observed: readonly RunId[],
): SessionView {
  if (!observed.length) return view;
  const owners = new Set(observed);
  const runs = HashMap.mutate(view.runs, (runs) => {
    for (const id of owners) {
      const run = runViewOf(view, id);
      if (!run) continue;
      // These act on the local copy or its files without directing the task.
      const actions = run.actions.filter(
        (action) =>
          action === 'openRunStorage' ||
          action === 'export' ||
          action === 'copy',
      );
      HashMap.set(runs, id, { ...run, actions, takesFollowUps: false });
    }
  });
  return {
    ...view,
    runs,
    requests: view.requests.filter((request) => !owners.has(request.runId)),
  };
}
