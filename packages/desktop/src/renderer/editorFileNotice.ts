// The editor pane's notice: a failed editor load, open, reload, or save is
// reported above the editor, not only to the log. A save that fails silently
// leaves the user believing the file is on disk, and a reload that fails
// silently leaves them editing a version that is no longer on disk: both can
// cost them work.

import { getBasename, toErrorMessage } from '@texra-ai/worldline/schemas';
import { nothing, render } from 'lit';

import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderNotice } from '@ui/wa/notice';

interface Notice {
  readonly message: string;
  /** The answers it offers, each a button. */
  readonly actions: readonly { readonly label: string; run(): void }[];
}

/** The notice of the editor of the file at `path`. */
export function createEditorFileNotice(
  path: string,
  options: {
    /** The log sink; every reported failure goes there as well. */
    onError(error: unknown): void;
    retrySave(): void;
  },
) {
  const name = getBasename(path);
  const element = document.createElement('div');
  element.className = 'desktop-editor-notice';
  let notice: Notice | undefined;

  function show(next: Notice | undefined): void {
    notice = next;
    render(
      notice === undefined
        ? nothing
        : renderNotice({
            tone: 'danger',
            role: 'alert',
            body: notice.message,
            actions: [
              ...notice.actions.map((action) =>
                renderLabeledActionButton({
                  text: action.label,
                  kind: 'secondary',
                  onClick: () => action.run(),
                }),
              ),
              renderLabeledActionButton({
                text: 'Dismiss',
                onClick: () => show(undefined),
              }),
            ],
          }),
      element,
    );
  }

  return {
    element,

    report(action: 'load' | 'open' | 'reload' | 'save', error: unknown): void {
      options.onError(error);
      const detail = toErrorMessage(error);
      const headline = {
        load: 'The editor could not load. Open a file to try again.',
        open: `Could not open ${name}.`,
        reload: `Could not reload ${name}. Saving now will overwrite the file on disk.`,
        save: `Could not save ${name}. Your changes are still in the editor.`,
      }[action];
      show({
        message: `${headline} ${detail}`,
        actions:
          action === 'save'
            ? [{ label: 'Try again', run: options.retrySave }]
            : [],
      });
    },

    /** A save found the file rewritten since the editor read it (a run, or
     *  another editor): nothing was written, and the user picks a side. */
    changedOnDisk(answers: { overwrite(): void; reload(): void }): void {
      show({
        message: `${name} changed on disk since it was opened. Your changes are still in the editor.`,
        actions: [
          { label: 'Overwrite', run: answers.overwrite },
          { label: 'Reload from disk', run: answers.reload },
        ],
      });
    },

    /** A later success retires the notice. */
    clear(): void {
      if (notice !== undefined) show(undefined);
    },
  };
}
