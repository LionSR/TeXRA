// What the TUI shows beside a run's questions, whose card reads
// `questionQueue.ts`: notices as transcript rows, and a bell when a question
// comes up.

import { runViewOf } from '@texra-ai/worldline/schemas';
import type { PresentationEventHandlers } from '@texra-ai/worldline/host';
import { subscribeToSignalChanges } from '@texra/shared/signals';
import {
  formatInstructionActionHint,
  instructionActions,
} from '@ui/copy/instructionActions';
import { shownFailureText } from '@ui/copy/modelAccess';

import { notify } from '../notifications/terminalNotifier';
import { runAttentionLine, runStatusLabel } from '@ui/copy/runStatus';
import { listing } from './sessionView';
import { attentionRequestIds, currentQuestion } from './questionQueue';
import { appendLocalErrorTranscript, appendLocalNotice } from './transcript';

/**
 * Where the chat shows a notice: as a transcript row, where the person is
 * reading. Ink owns the terminal while the chat runs, so nothing here writes
 * stdout or stderr.
 */
export const presentInTranscript: PresentationEventHandlers = Object.freeze({
  requestShowError: (payload) =>
    appendLocalErrorTranscript(shownFailureText(payload)),
  requestShowInstruction: ({ key, message }) =>
    appendLocalNotice(
      `${message}${formatInstructionActionHint(instructionActions(key))}`,
    ),
});

/**
 * Ring the terminal when a request first becomes the foreground modal. One
 * subscription per TUI session; a re-presentation after a promotion never
 * re-fires it. Requests from descendants and other open projects show
 * over the selected stream. Other local runs wait for selection.
 */
export function announceForegroundQuestions(): () => void {
  const announced = new Set<string>();
  const check = (): void => {
    const pending = currentQuestion.get();
    if (!pending) return;
    // A request the view dropped is never presented again, so its entry
    // leaves too.
    const live = attentionRequestIds.get();
    for (const id of announced) if (!live.has(id)) announced.delete(id);
    const { requestId: id, runId } = pending;
    if (announced.has(id)) return;
    announced.add(id);
    const run = runViewOf(
      pending.project?.view.current().listing ?? listing.get(),
      runId,
    );
    // A request whose run the view does not hold yet still rings, unnamed.
    notify(
      run === undefined
        ? runStatusLabel('waitingOnUser')
        : runAttentionLine(run, 'waitingOnUser'),
    );
  };
  check();
  return subscribeToSignalChanges([currentQuestion], check);
}
