// Third-party imports
import { noChange } from 'lit';
import { Directive, directive } from 'lit/directive.js';

// Local imports - session
import {
  changedRunIds,
  runViewOf,
  type RunId,
  type SessionListing,
} from '@texra-ai/worldline/schemas';
import { sameTaskList, type Surface } from '@texra/shared/session/surface';

/** A task list reads selection, filters and run controls, never drafts. */
export const taskListProperty = Object.freeze({
  attribute: false,
  hasChanged: (next: Surface, previous?: Surface) =>
    !previous || !sameTaskList(next, previous),
});

class ChildViewDirective extends Directive {
  private previous?: SessionListing;
  private owner?: RunId;

  render(view: SessionListing, owner: RunId): SessionListing | typeof noChange {
    // Compare adjacent snapshots even when the element needed no update.
    const previous = this.owner === owner ? this.previous : undefined;
    this.previous = view;
    this.owner = owner;
    if (!previous || previous.requests !== view.requests) return view;
    const changes = changedRunIds(previous, view);
    if (!changes) return view;
    for (const id of changes) {
      if (
        runViewOf(view, id)?.ancestors.some((ancestor) => ancestor.id === owner)
      )
        return view;
    }
    return noChange;
  }
}

/** Deliver a view for child summaries when their status, headline or
 * answerable requests may have changed. A missed listing reads the full view. */
export const childView = directive(ChildViewDirective);
