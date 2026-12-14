// TUI side of the request protocol.
//
// A run asks a person with `request.opened`; the session view lists it in
// `view.requests` until a `request.decided` answers it, and the modal reads
// that list (`approvalQueue.ts`). This module owns only what a request needs
// before it can be shown or answered on this host: a tool edit's preview.
//
// The attached host answers nothing on its own: it stages each listed tool
// edit's preview for the modal, and presents events as transcript rows.

import { Effect } from 'effect';

import type { PresentationEventHandlers } from '@texra-ai/worldline/host';
import {
  withLogChannel,
  type SettingsStores,
} from '@texra-ai/worldline/plugins';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import { followToolEditPreviews } from '@texra/controllers/approval/ToolEditApprovalController';
import { subscribeToSignalChanges } from '@texra/shared/signals';
import {
  formatInstructionActionHint,
  instructionActions,
} from '@ui/copy/instructionActions';
import { shownFailureText } from '@ui/copy/modelAccess';

import { notify } from '../notifications/terminalNotifier';
import { runAttentionLine, runStatusLabel } from '@ui/copy/runStatus';
import { currentView, runViewOf } from './sessionView';
import {
  attentionRequests,
  currentApproval,
  dropPresentation,
  pruneToLive,
  stagePresentation,
} from './approvalQueue';
import { appendLocalErrorTranscript, appendLocalNotice } from './transcript';
import type { Session, HostInteractions } from '@texra-ai/worldline';
import type { ScopeRunner } from '../../scopeRunner';

/**
 * What this host holds for its lifetime: the session its denial notices read
 * the policy from and its decisions land on, the settings slots a retry's
 * key prompt goes through, and the chat's runner, under which its own work
 * runs. All three come from the chat session's caller, which holds them
 * already.
 */
interface TuiApprovalStores {
  /** Where its decisions land and its pending requests are read: the
   *  chat's session, here or in the service. */
  readonly requests: Pick<Session, 'request'> & {
    readonly view: Pick<Session['view'], 'changes' | 'current'>;
  };
  /** The settings slots a key prompt reads a provider's display name and key
   *  URL from, so a retry that has to ask for a credential words the ask the
   *  same way `/key` does. */
  readonly settings: SettingsStores;
  /** The chat's runner: this attachment's work runs in a scope under the
   *  chat's, which ends with `dispose` or with the chat. */
  readonly chat: ScopeRunner;
}

/** The TUI's presentation host, and the host commands it performs for the
 *  chat's decisions while it is attached. */
interface TuiHostInteractions extends HostInteractions {
  readonly performHost: (command: HostCommand) => void;
  /** Close what the host runs for its attachment: the pending-request
   *  follower and the own-key switches in flight. */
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

/** Create the TUI's presentation host. */
export function createTuiHostInteractions(
  stores: TuiApprovalStores,
): TuiHostInteractions {
  /** The attachment's lifetime: the pending-request follower. An
   *  attachment that is gone answers for nobody, so `dispose` closes it. */
  const attached = stores.chat.child();

  const performHost = (command: HostCommand): void => {
    // Every capability belongs to a windowed host's surfaces; no TUI
    // action names one, so reaching here is a defect.
    attached.fork(
      Effect.logWarning(
        `The TUI does not perform the ${command.kind} host capability.`,
      ).pipe(withLogChannel('cli.tui')),
    );
  };

  /**
   * Stage each listed tool edit's card with its preview until the view
   * drops it. The session decided everything its policy decides before the
   * request was listed, so what is listed waits for a person. A preview
   * that could not be read is said on the card itself.
   */
  attached.fork(
    followToolEditPreviews(stores.requests, ({ requestId }, tui) =>
      Effect.acquireRelease(
        Effect.sync(() => stagePresentation(requestId, tui)),
        () => dropPresentation(requestId),
      ),
    ),
  );
  return {
    performHost,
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
 * re-fires it. The selection stays where it is: a descendant's request shows
 * over the selected stream (`approvalVisibleForSelection`), and any other
 * waits behind the status bar's count and the session list's marker until
 * the user goes to it.
 */
export function announceForegroundApprovals(): () => void {
  const announced = new Set<string>();
  const check = (): void => {
    const pending = currentApproval.get();
    if (!pending) return;
    // A decided request is never presented again, so its entry leaves too.
    pruneToLive(
      new Set(attentionRequests.get().map((request) => request.requestId)),
      announced,
    );
    const { requestId: id, runId } = pending;
    if (announced.has(id)) return;
    announced.add(id);
    const run = runViewOf(currentView(), runId);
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
