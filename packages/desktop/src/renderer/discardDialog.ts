import { html, render } from 'lit';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';

import { DISCARD_CHANGES_COPY } from '../shared/discardChangesCopy';
import { createOverlayDialog } from './overlayDialog';

/**
 * Returns a function that asks before closing a tab with unsaved changes.
 * `discard` runs only when Discard is chosen; closing the dialog any other way keeps the tab.
 * Requests wait their turn: closing a group with several unsaved tabs
 * asks about each one in order.
 */
export function createDiscardChangesDialog(appRoot: HTMLElement) {
  const message = document.createElement('div');
  const dialog = createOverlayDialog(
    'desktop-discard-overlay',
    DISCARD_CHANGES_COPY.question,
  );
  // The head is the request on screen. `showing` stays true until the
  // dialog has finished closing; `answered` stops a second answer (a
  // double click, or the wa-hide a Discard click causes) from taking the
  // next request.
  const queue: { title: string; discard: () => void }[] = [];
  let showing = false;
  let answered = false;
  const showHead = () => {
    const head = queue[0];
    if (!head) return;
    showing = true;
    answered = false;
    message.textContent = `${head.title} has unsaved changes. Close it and discard them?`;
    dialog.open = true;
  };

  render(
    html`${message}${renderLabeledActionButton({
      slot: 'footer',
      text: DISCARD_CHANGES_COPY.keep,
      kind: 'secondary',
      className: 'desktop-discard-cancel',
      onClick: () => {
        dialog.open = false;
      },
    })}${renderLabeledActionButton({
      slot: 'footer',
      text: DISCARD_CHANGES_COPY.discard,
      kind: 'danger',
      className: 'desktop-discard-confirm',
      onClick: () => {
        if (answered) return;
        answered = true;
        const head = queue.shift();
        dialog.open = false;
        head?.discard();
      },
    })}`,
    dialog,
  );
  appRoot.append(dialog);
  // Keep editing, the close button and Escape all close through wa-hide.
  dialog.addEventListener('wa-hide', () => {
    if (answered) return;
    answered = true;
    queue.shift();
  });
  dialog.addEventListener('wa-after-hide', () => {
    // The dialog sets `open = false` just before this event. Reopening in the
    // same update leaves `open` unchanged, so the dialog would never show its
    // modal: show the next request once that update has run.
    void dialog.updateComplete.then(() => {
      showing = false;
      showHead();
    });
  });

  return (title: string, discard: () => void): void => {
    queue.push({ title, discard });
    if (!showing) showHead();
  };
}
