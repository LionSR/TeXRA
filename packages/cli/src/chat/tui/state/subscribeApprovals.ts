// TUI side of the request protocol.
//
// A run asks a person with a request the session view lists in
// `view.requests` until it is answered, and the modal reads that list
// (`approvalQueue.ts`). This module owns only what a request needs
// before it can be shown or answered on this host: a tool edit's preview.
//
// The attached host answers nothing on its own: it stages each listed tool
// edit's preview for the modal, and presents events as transcript rows.

import { Effect } from 'effect';

import { runViewOf } from '@texra-ai/worldline/schemas';
import type { PresentationEventHandlers } from '@texra-ai/worldline/host';
import { followToolEditPreviews } from '@texra/controllers/approval/ToolEditApprovalController';
import { subscribeToSignalChanges } from '@texra/shared/signals';
import {
  formatInstructionActionHint,
  instructionActions,
} from '@ui/copy/instructionActions';
import { shownFailureText } from '@ui/copy/modelAccess';

import { notify } from '../notifications/terminalNotifier';
import { runAttentionLine, runStatusLabel } from '@ui/copy/runStatus';
import { listing } from './sessionView';
import {
  attentionRequests,
  currentApproval,
  dropPresentation,
  stagePresentation,
} from './approvalQueue';
import { appendLocalErrorTranscript, appendLocalNotice } from './transcript';
import type { Session, HostInteractions } from '@texra-ai/worldline';
import type { ScopeRunner } from '../../scopeRunner';

/**
 * What this host holds for its lifetime: the session its denial notices read
 * the policy from and its decisions land on, and the chat's runner, under
 * which its own work runs. Both come from the chat session's caller, which
 * holds them already.
 */
interface TuiApprovalStores {
  /** Where its decisions land and its pending requests are read: the
   *  chat's session, here or in the service. */
  readonly requests: Pick<Session, 'request'> & {
    readonly view: Pick<Session['view'], 'requests'>;
  };
  /** The chat's runner: this attachment's work runs in a scope under the
   *  chat's, which ends with `dispose` or with the chat. */
  readonly chat: ScopeRunner;
}

/** The TUI's presentation host. */
interface TuiHostInteractions extends HostInteractions {
  /** Close what the host runs for its attachment: the pending-request
   *  follower. */
  readonly dispose: () => void;
}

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

/** Stage the edit in the session that holds both sides of the diff.
 * The request scope also drops the preview on cancellation or close. */
export const followTuiPreviews = (session: TuiApprovalStores['requests']) =>
  followToolEditPreviews(session, ({ requestId }, tui) =>
    Effect.acquireRelease(
      Effect.sync(() => stagePresentation(requestId, tui)),
      () => dropPresentation(requestId),
    ),
  );

/** Create the TUI's presentation host. */
export function createTuiHostInteractions(
  stores: TuiApprovalStores,
): TuiHostInteractions {
  /** The attachment's lifetime: the pending-request follower. An
   *  attachment that is gone answers for nobody, so `dispose` closes it. */
  const attached = stores.chat.child();

  attached.fork(followTuiPreviews(stores.requests));
  return {
    // Rendered here, synchronously: there is no program for the session
    // to fork.
    emit: (event, payload) => {
      presentInTranscript[event](payload);
    },
    dispose: attached.close,
  };
}

/**
 * Ring the terminal when a request first becomes the foreground modal. One
 * subscription per TUI session; a re-presentation after a promotion never
 * re-fires it. Requests from descendants and other open projects show
 * over the selected stream. Other local runs wait for selection.
 */
export function announceForegroundApprovals(): () => void {
  const announced = new Set<string>();
  const check = (): void => {
    const pending = currentApproval.get();
    if (!pending) return;
    // A request the view dropped is never presented again, so its entry
    // leaves too.
    const live = new Set(
      attentionRequests.get().map((request) => request.requestId),
    );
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
  return subscribeToSignalChanges([currentApproval], check);
}
