// What the chat TUI shows for the app: its notices, and the review of one of
// Bot's operations. A notice is a local transcript notice, which cannot fail.
// The review is a foreground form: it takes the App's one `activeForm` slot,
// and waits in the slot's own queue (`formSlot`) while another form holds it.

// Third-party imports
import { Effect } from 'effect';
import { useInput, useWindowSize } from 'ink';

// Local imports
import type { Notices } from '@texra/hosts/uiHosts';

import { visibleControlText } from '@cli/runtime/terminal/terminalText';
import { useTypingAhead } from '@cli/tui/typingPause';
import { borderedPanelContentWidth } from '@cli/tui/ui/BorderedPanel';
import { CANCEL_HINT } from '@cli/tui/ui/KeyHints';
import { botReviewDetails } from '@ui/copy/delegationApproval';
import type { BotReview } from '@texra/shared/session/botReview';
import { FormFrame, formFrameChromeRows } from '../forms/_shared/FormFrame';
import { ScrollableModalText } from '../modals/ScrollableModalText';
import { closeActiveForm, openActiveForm } from '../state/formSlot';
import { appendLocalNotice } from '../state/transcript';

/**
 * The same single-operation review the desktop shows. Keep all of the
 * proposed text visible, even where an instruction needs scrolling.
 *
 * The form claims the App's foreground slot through `openActiveForm`, as the
 * slash-command forms do, so one opened while another form is on screen waits
 * behind it, in arrival order, rather than unmounting it and throwing away
 * what the user typed. The slot is released on every exit: the App closes the
 * form itself when it answers, and the finalizer closes it from here, which
 * gives up a queued place just as it gives up the slot.
 */
export const reviewBot = (review: BotReview): Effect.Effect<boolean> =>
  Effect.callback((resume) => {
    // The form is re-rendered on every frame, so its answer callback is
    // latched: a second keypress landing between the answer and the
    // unmount must not resume this fiber twice.
    let answered = false;
    const form = openActiveForm({
      render: (onDone: () => void, availableRows: number) => (
        <BotDialog
          review={review}
          answer={(approved) => {
            if (answered) return;
            answered = true;
            onDone();
            resume(Effect.succeed(approved));
          }}
          rows={availableRows}
        />
      ),
    });
    return Effect.sync(() => closeActiveForm(form));
  });

function BotDialog({
  review,
  answer,
  rows,
}: {
  readonly review: BotReview;
  readonly answer: (approved: boolean) => void;
  readonly rows: number;
}) {
  const { title, action, fields, text, label } = botReviewDetails(review);
  // `y` is the desktop's confirm button, worded as it is.
  const hints = [
    { key: 'y', action: action.toLowerCase() },
    { key: 'n', action: 'decline' },
    CANCEL_HINT,
  ];
  const width = borderedPanelContentWidth(useWindowSize().columns);
  const lines = [
    ...fields.map(
      ({ label, value, id }) =>
        `${label.padEnd(10)}${JSON.stringify(value)}${id ? '  ' + id : ''}`,
    ),
    ...(text === undefined ? [] : ['', label, text]),
  ];
  const ahead = useTypingAhead();
  useInput(
    (input, key) => {
      if (key.escape || input === 'n') answer(false);
      else if (!key.ctrl && !key.meta && input === 'y') answer(true);
    },
    { isActive: !ahead },
  );
  return (
    <FormFrame title={visibleControlText(title)} hints={hints} tone="warning">
      <ScrollableModalText
        text={visibleControlText(lines.join('\n'))}
        rows={rows - formFrameChromeRows(title, hints, width)}
        width={width}
        scrollHint="scroll review"
      />
    </FormFrame>
  );
}

/** The TUI's notices: each a transcript notice, whose level reads from its
 *  words. */
export const tuiNotices: Notices = {
  notify: (_level, message) => Effect.sync(() => appendLocalNotice(message)),
};
