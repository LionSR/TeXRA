// Local imports - session
import { sameRunListing, type SessionView } from '@texra-ai/worldline/schemas';
import { sameTaskList, type Surface } from '@texra/shared/session/surface';

/** A listing reads session facts and actions, never live transcript text. */
export const runListingProperty = Object.freeze({
  attribute: false,
  hasChanged: (next: SessionView, previous?: SessionView) =>
    !previous || !sameRunListing(next, previous),
});

/** A task list reads selection, filters and run controls, never drafts. */
export const taskListProperty = Object.freeze({
  attribute: false,
  hasChanged: (next: Surface, previous?: Surface) =>
    !previous || !sameTaskList(next, previous),
});
