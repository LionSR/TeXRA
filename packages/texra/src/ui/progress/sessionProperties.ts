// Third-party imports
import { noChange } from 'lit';
import { Directive, directive } from 'lit/directive.js';

// Local imports - session
import {
  changedRunIds,
  runViewOf,
  sameRunListing,
  type RunId,
  type SessionView,
} from '@texra-ai/worldline/schemas';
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

class ChildViewDirective extends Directive {
  private previous?: SessionView;
  private owner?: RunId;

  render(view: SessionView, owner: RunId): SessionView | typeof noChange {
    // Compare adjacent snapshots even when the element needed no update.
    const previous = this.owner === owner ? this.previous : undefined;
    this.previous = view;
    this.owner = owner;
    if (!previous || previous.requests !== view.requests) return view;
    // A paint can skip several text updates. The host only streams text
    // for the subscribed transcripts, and changing that set changes the listing.
    const listed = !sameRunListing(previous, view);
    const changes =
      changedRunIds(previous, view) ??
      (listed ? undefined : view.transcriptSeq.keys());
    if (!changes) return view;
    for (const id of changes) {
      const run = runViewOf(view, id);
      if (
        run?.ancestors.some((ancestor) => ancestor.id === owner) &&
        (listed || run.latestLine !== runViewOf(previous, id)?.latestLine)
      )
        return view;
    }
    return noChange;
  }
}

/** Deliver a view for child summaries when their status, headline or
 * answerable requests may have changed. A missed listing reads the full view. */
export const childView = directive(ChildViewDirective);
