// Ink root: conversation and optional panels above stable status, approval, and input chrome.

// Third-party imports
import { computed } from '@lit-labs/signals';
import { Effect, FiberHandle, SubscriptionRef } from 'effect';
import { Text, useApp, useInput, useWindowSize, type Key } from 'ink';
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

// Local imports - shared runtime
import {
  runViewOf,
  type RunId,
  type RunView,
  acceptsFollowUp,
  joinFacts,
  Rejected,
} from '@texra-ai/worldline/schemas';
import { commandFromView } from '@texra/shared/session/surface';
import { IS_WINDOWS } from '@texra-ai/worldline/node';
import { isCtrlInput, metaChordInput } from '@cli/tui/inputKeys';
import { holdSignals } from '@cli/runtime/platform/processSignals';
import { visibleControlText } from '@cli/runtime/terminal/terminalText';
import { defaultShortcutModifierLabel } from '@cli/runtime/terminal/shortcutLabels';
import { AGENT_LIST } from '@ui/copy/nestedRuns';
import {
  APPROVAL_FOREGROUND_MAX_ROWS,
  chordTextInput,
  ESC_CHORD_WINDOW_MS,
  FORM_FOREGROUND_MAX_ROWS,
  foregroundSurfaceKind,
  type ForegroundSurfaceKind,
} from './appInteractionPolicy';
import { ApprovalModal } from './modals/ApprovalModal';
import { InfoPane } from './panes/InfoPane';
import { TranscriptReader } from './panes/ReaderPane';
import { ScriptStagePopup } from './panes/ScriptStagePopup';
import {
  InputBar,
  type InputBarHandle,
  type InputBarProps,
} from './panes/InputBar';
import {
  ConversationRegion,
  type ForegroundSurface,
} from './panes/ConversationRegion';
import type { ChatScrollback } from './panes/staticTranscriptRing';
import { useMountScope } from './state/useMountScope';
import { StatusBar } from './panes/StatusBar';
import {
  foregroundApproval,
  promoteApprovalsForRun,
} from './state/approvalQueue';
import {
  ActiveDraftScope,
  createActiveDraftRegistry,
} from './input/activeDraft';
import { activeForm, closeActiveForm } from './state/formSlot';
import {
  rootRunId,
  selectedRunId as selectedRunIdSignal,
  serviceOutage,
  sessionViewFailure as sessionViewFailureSignal,
  closeInfoPane,
  closeForegroundReader,
  foregroundReader as foregroundReaderSignal,
  formProgress as formProgressSignal,
  infoPane as infoPaneSignal,
  openTranscriptReader,
  openScriptPopup,
  scriptPopupView as scriptPopupViewSignal,
  updateScriptPopupView,
  reverseSearchOpen as reverseSearchOpenSignal,
  slashPaletteOpen as slashPaletteOpenSignal,
  sessionListAvailable,
  sessionShortcut,
  focusRun,
  childListFocused as childListFocusedSignal,
  focusChildList,
  highlightChildListRun,
} from './state/cliState';
import {
  appendLocalNotice,
  appendLocalRequestRejection,
  scriptAvailable,
} from './state/transcript';
import { runLabelOf, visitedRun } from './state/sessionRunState';
import { resumableRunId, listing } from './state/sessionView';
import { useSignal } from './state/useSignal';
import type { Session } from '@texra-ai/worldline';
import type { InputHistory } from './history/inputHistory';
import {
  EMPTY_DRAFT,
  resolveDraft,
  type InputDraft,
  type SubmittedDraft,
} from './input/draftAttachments';
import { useChatProcess } from './chatProcess';
import type { TerminalTitleController } from './terminalTitle';

const hidesInput = computed(() => {
  const visited = visitedRun.get();
  return visited !== undefined && !acceptsFollowUp(visited);
});
const readerLabel = computed(() => {
  const reader = foregroundReaderSignal.get();
  const run = reader && runViewOf(listing.get(), reader.runId);
  return run && runLabelOf(run);
});

// Jump-to-waiting: surface the newly focused run's pending approval right
// away instead of leaving it queued behind other runs' items.
function focusRunAndPromoteApprovals(runId: RunId | null): void {
  focusRun(runId);
  if (runId !== null) promoteApprovalsForRun(runId);
}

/** Where Escape leads from the run on screen: an agent's parent, or from
 *  another task back to the chat's own (null before it has one). Undefined
 *  on the chat's own task. */
function wayBack(): RunId | null | undefined {
  const visited = visitedRun.get();
  return visited && (visited.parentId ?? rootRunId.get() ?? null);
}

interface AppProps {
  /** The chat's session, here or in the service: approval decisions and
   *  run requests land on it,
   *  threaded from the chat surface that opened it. */
  readonly session: Session;
  /** The chat's draft, which the input bar edits. */
  readonly draft: SubscriptionRef.SubscriptionRef<InputDraft>;
  readonly onSubmit: (message: SubmittedDraft, holdUntil?: 'turn') => void;
  /** Take the newest queued message back into the draft; false when none is
   *  waiting. */
  readonly onTakeBack: () => boolean;
  /** The chat's header and terminal restarts. */
  readonly scrollback: ChatScrollback;
  /** Hand the second Ctrl+C (the one no draft consumed) to the host's SIGINT
   *  policy. Required: the App owns draft discard, never process lifecycle. */
  readonly onCtrlC: () => void;
  /** The terminal's title, idle while Ctrl-Z has the process stopped. */
  readonly title: TerminalTitleController;
  readonly history: InputHistory;
}

export function App(props: AppProps): React.JSX.Element {
  const { chat } = useChatProcess();
  const requests = props.session;
  // The root owns shortcuts and selection. The transcript panes follow live text.
  const pending = useSignal(foregroundApproval);
  const readerName = useSignal(readerLabel);
  // The selection and the reader arrive already resolved against the view
  // (their signals own that rule), so render derives from finished values.
  const activeRunId = useSignal(selectedRunIdSignal);
  const outage = useSignal(serviceOutage);
  const sessionViewFailure = useSignal(sessionViewFailureSignal);
  const foregroundForm = useSignal(activeForm);
  const formProgress = useSignal(formProgressSignal);
  const infoPane = useSignal(infoPaneSignal);
  const foregroundReader = useSignal(foregroundReaderSignal);
  const slashPaletteOpen = useSignal(slashPaletteOpenSignal);
  const reverseSearchOpen = useSignal(reverseSearchOpenSignal);
  const formBusy = formProgress?.status === 'running';
  const childListFocused = useSignal(childListFocusedSignal);
  const { columns, rows } = useWindowSize();
  const inputBarRef = useRef<InputBarHandle>(null);
  const activeDraftRegistry = useMemo(() => createActiveDraftRegistry(), []);
  // One owner of "a foreground surface is up": the surface kind itself.
  // `undefined` is exactly the no-surface case (every reader target carries a
  // `kind`), so nothing derives that fact a second time and the two can never
  // disagree.
  const foregroundKind = foregroundSurfaceKind({
    activeFormOpen: foregroundForm !== undefined,
    formBusy,
    infoPaneOpen: infoPane !== undefined,
    pendingApproval: pending !== undefined,
    readerOpen: foregroundReader !== undefined,
  });
  const foregroundOpen = foregroundKind !== undefined;
  const childInputHidden = useSignal(hidesInput);
  // A dead session view ends this session; an outage passes when the service
  // is back.
  let unavailable: InputBarProps['disabledMessage'];
  if (sessionViewFailure !== undefined)
    unavailable = { text: sessionViewFailure, tone: 'danger' };
  else if (outage !== null) unavailable = { text: outage, tone: 'warning' };
  const appInputDisabled = foregroundOpen || childListFocused;
  const inputDisabledMessage = childListFocused
    ? { text: AGENT_LIST.choosing }
    : unavailable;
  const inputDisabled =
    appInputDisabled || childInputHidden || unavailable !== undefined;
  // One gate for "the App owns the keyboard": focus shortcuts and bare Escape
  // both derive from these same three facts.
  const focusShortcutsActive =
    !appInputDisabled && !slashPaletteOpen && !reverseSearchOpen;
  // Bare Escape's deferred chord timer reads the committed render's gate
  // through this ref.
  const focusShortcutsActiveRef = useRef(focusShortcutsActive);
  useLayoutEffect(() => {
    focusShortcutsActiveRef.current = focusShortcutsActive;
  });
  const inputBarVisible =
    !foregroundOpen &&
    (!childInputHidden || childListFocused || unavailable !== undefined);

  const scriptPopup = useSignal(scriptPopupViewSignal);
  const stopChild = (run: Pick<RunView, 'id' | 'createdAt'>): void => {
    const req = commandFromView(requests.view.current(), {
      kind: 'run.stop',
      runId: run.id,
      createdAt: run.createdAt,
      reason: 'user',
    });
    if (req instanceof Rejected) return appendLocalRequestRejection(req);
    chat.fork(
      Effect.catch(requests.request(req), (error) =>
        Effect.sync(() => appendLocalRequestRejection(error)),
      ),
    );
  };
  const focusSession = (runId: RunId): void => {
    highlightChildListRun(runId);
    focusChildList(false);
    if (resumableRunId(runViewOf(listing.get(), runId))) {
      props.onSubmit(
        resolveDraft({ ...EMPTY_DRAFT, text: `/resume ${runId}` }).message,
      );
    } else {
      focusRunAndPromoteApprovals(runId);
    }
  };
  const archiveInfoPane = useCallback((lines: readonly string[]) => {
    if (infoPaneSignal.get()?.lines !== lines) return;
    closeInfoPane();
    appendLocalNotice(lines.join('\n'));
  }, []);
  function renderReader(
    reader: NonNullable<typeof foregroundReader>,
    availableRows: number,
  ): React.ReactNode {
    const label = readerName ?? reader.runId;
    switch (reader.kind) {
      case 'transcript':
        return (
          <TranscriptReader
            availableRows={availableRows}
            onClose={closeForegroundReader}
            runId={reader.runId}
            title={`Transcript: ${label}`}
          />
        );
      case 'script':
        return (
          <ScriptStagePopup
            availableRows={availableRows}
            onClose={closeForegroundReader}
            onFocusRun={(runId) => {
              closeForegroundReader();
              focusRunAndPromoteApprovals(runId);
            }}
            onOpenTranscript={openTranscriptReader}
            onStop={stopChild}
            onViewChange={updateScriptPopupView}
            runId={reader.runId}
            view={scriptPopup}
          />
        );
    }
  }
  // One row per foreground surface: its row cap and how it renders. Which
  // surface is up is `foregroundSurfaceKind`'s precedence. A reader, like the
  // info pane, takes every row the layout can spare.
  const foregroundSurfaces: Record<ForegroundSurfaceKind, ForegroundSurface> = {
    form: {
      maxRows: FORM_FOREGROUND_MAX_ROWS,
      render: (availableRows) =>
        foregroundForm && (
          // Keyed on the slot entry, so a form that takes or regains the slot
          // mounts its own state instead of inheriting the last occupant's.
          <Fragment key={foregroundForm.id}>
            {foregroundForm.render(() => {
              formProgressSignal.set(undefined);
              // Through the slot owner, which hands the slot to whichever form
              // queued behind this one. A form that already lost the slot can
              // still run this from an in-flight operation, and the owner ignores
              // that close rather than unmounting whatever took its place, which
              // would leave a host dialog's fiber with no form to answer it.
              closeActiveForm(foregroundForm);
            }, availableRows)}
          </Fragment>
        ),
    },
    infoPane: {
      maxRows: undefined,
      render: (availableRows) =>
        infoPane ? (
          <InfoPane
            availableRows={availableRows}
            lines={infoPane.lines}
            onClose={closeInfoPane}
            onOverflow={archiveInfoPane}
            title={infoPane.title}
          />
        ) : null,
    },
    approval: {
      maxRows: pending && APPROVAL_FOREGROUND_MAX_ROWS[pending.payload.kind],
      render: (availableRows) =>
        pending ? (
          <Fragment key={pending.requestId}>
            {pending.project && (
              <Text bold wrap="truncate-middle">
                {visibleControlText(
                  joinFacts([
                    `Project ${pending.project.roots.workspace}`,
                    pending.runId,
                  ]),
                )}
              </Text>
            )}
            <ApprovalModal
              availableRows={availableRows - (pending.project ? 1 : 0)}
              payload={pending.payload}
              grant={pending.grant}
              // A word the request interrupted goes on in the draft.
              onTypedAhead={(input, key) => {
                if (
                  chordTextInput(input, key) &&
                  SubscriptionRef.getUnsafe(props.draft).text !== ''
                )
                  inputBarRef.current?.appendInput(input);
              }}
              onDecide={(decision) =>
                pending.decide({ requests, chat }, decision)
              }
            />
          </Fragment>
        ) : null,
    },
    reader: {
      maxRows: undefined,
      render: (availableRows) =>
        foregroundReader && renderReader(foregroundReader, availableRows),
    },
  };
  const foregroundSurface =
    foregroundKind === undefined
      ? undefined
      : foregroundSurfaces[foregroundKind];

  // A bare Esc waiting out the chord window: the run it navigates from, and
  // the timer as a fiber in the App's mount scope, which the next key clears.
  const pendingEscapeRef = useRef<
    | { readonly back: RunId | null | undefined; readonly runId: RunId }
    | undefined
  >(undefined);
  const mount = useMountScope();
  const [escapeTimer] = useState(() => mount.sync(FiberHandle.make<void>()));
  // The key that just resolved a pending Esc chord. Ink hands every keypress
  // to each `useInput` listener in subscription order, so the draft may see
  // the key after this handler already cleared the pending chord; the key
  // stays held until the dispatch ends.
  const chordResolvedBy = useRef<string | undefined>(undefined);
  // While an Esc chord is pending the draft types no printable key: this
  // handler either takes it as a focus shortcut or hands it back through
  // `appendInput`, so the key lands once, whichever listener runs first.
  // Every other key (Enter, arrows, editing chords) stays the draft's.
  const holdsKeystroke = useCallback(
    (input: string, key: Key): boolean =>
      chordTextInput(input, key) &&
      (pendingEscapeRef.current !== undefined ||
        chordResolvedBy.current === input),
    [],
  );

  const clearPendingEscape = () => {
    if (pendingEscapeRef.current === undefined) return;
    pendingEscapeRef.current = undefined;
    mount.sync(FiberHandle.clear(escapeTimer));
  };

  const handleMetaShortcut = (value: string): boolean => {
    if (!/^[1-9]$/.test(value)) return false;
    const target = sessionShortcut(Number(value));
    if (!target) return false;
    focusRunAndPromoteApprovals(target);
    return true;
  };

  const appOwnsEscape = (): boolean => focusShortcutsActiveRef.current;

  // Bare Escape only navigates: it never stops a run (Ctrl-C does), so an
  // extra Escape after closing a panel cannot cost the user their turn.
  const bareEscapeActive = (): boolean =>
    appOwnsEscape() && wayBack() !== undefined;

  const handleBareEscape = (runId: RunId): boolean => {
    const back = wayBack();
    if (
      selectedRunIdSignal.get() !== runId ||
      !appOwnsEscape() ||
      back === undefined
    ) {
      return false;
    }
    focusRunAndPromoteApprovals(back);
    return true;
  };

  const handlePendingBareEscape = (
    runId: RunId,
    back: RunId | null | undefined,
  ): boolean => wayBack() === back && handleBareEscape(runId);

  const scheduleBareEscape = (runId: RunId) => {
    clearPendingEscape();
    const back = wayBack();
    pendingEscapeRef.current = { back, runId };
    mount.fork(
      FiberHandle.run(
        escapeTimer,
        Effect.sleep(ESC_CHORD_WINDOW_MS).pipe(
          Effect.andThen(
            Effect.sync(() => {
              pendingEscapeRef.current = undefined;
              handlePendingBareEscape(runId, back);
            }),
          ),
        ),
      ),
    );
  };

  // Shared tail of both bare-Escape trigger sites below: defer through the
  // meta-chord disambiguation window when one may be in flight, otherwise
  // handle the escape immediately. Bare Esc must give a numbered run-focus
  // chord a chance to resolve while that binding is on screen; `Alt`-chord
  // platforms are unaffected, since their Esc+key sequences arrive as one
  // burst, resolved synchronously by `metaChordInput`.
  const deferOrHandleBareEscape = (runId: RunId): void => {
    if (
      defaultShortcutModifierLabel() === 'Esc' &&
      sessionListAvailable.get()
    ) {
      scheduleBareEscape(runId);
    } else {
      handleBareEscape(runId);
    }
  };

  // Job control (Ctrl-Z, `kill -TSTP`, `fg`). Raw mode keeps the tty driver
  // from turning ^Z into a signal, so the parsed key lands here too. The
  // process stops inside `kill` and goes on after it, so Ink gives the
  // terminal back and takes it again around the stop. A listener replaced
  // SIGTSTP's default action, so the stop is SIGSTOP's.
  const { suspendTerminal } = useApp();
  const { title } = props;
  const stoppedHere = useRef(false);
  const restore = useCallback(
    (stop?: () => void): void => {
      void suspendTerminal(() => {
        stop?.();
        // A stopped process is not told of a resize: read the size again.
        process.kill(process.pid, 'SIGWINCH');
        title.resume();
      });
    },
    [suspendTerminal, title],
  );
  const suspend = useCallback((): void => {
    if (IS_WINDOWS) return;
    title.suspend();
    restore(() => {
      stoppedHere.current = true;
      process.kill(process.pid, 'SIGSTOP');
    });
  }, [restore, title]);
  // A `kill -STOP` from outside gives no warning, and the shell takes the
  // terminal back in its own mode: take it again when the process goes on.
  const goOn = useCallback((): void => {
    if (!stoppedHere.current) restore();
    stoppedHere.current = false;
  }, [restore]);
  useEffect(
    () =>
      IS_WINDOWS ? undefined : holdSignals({ SIGTSTP: suspend, SIGCONT: goOn }),
    [suspend, goOn],
  );

  // Single App-level keyboard entry point. Ink broadcasts every keystroke to all
  // mounted useInput handlers, so keeping the App's shortcuts in one always-on
  // handler (gating internally) is clearer than several hooks racing on the same
  // chord. Stays mounted so Ctrl+C works even while a modal/form owns the input.
  useInput((input, key) => {
    const pendingEscape = pendingEscapeRef.current;
    if (pendingEscape !== undefined) {
      clearPendingEscape();
      if (key.escape) {
        const previousRunId = selectedRunIdSignal.get();
        const handledPendingEscape = handlePendingBareEscape(
          pendingEscape.runId,
          pendingEscape.back,
        );
        const currentRunId = selectedRunIdSignal.get();
        if (
          currentRunId === undefined ||
          (handledPendingEscape && currentRunId === previousRunId) ||
          !bareEscapeActive()
        ) {
          return;
        }
        deferOrHandleBareEscape(currentRunId);
        return;
      }
      const arrowInput =
        key.upArrow || key.downArrow || key.leftArrow || key.rightArrow;
      if (!key.ctrl && !key.tab && (input.length > 0 || arrowInput)) {
        chordResolvedBy.current = input;
        queueMicrotask(() => {
          chordResolvedBy.current = undefined;
        });
        if (appOwnsEscape() && handleMetaShortcut(input)) return;
        const inputWasDisabled = inputDisabled;
        const handled = handlePendingBareEscape(
          pendingEscape.runId,
          pendingEscape.back,
        );
        // The draft held the key back: it goes to whichever draft now shows.
        if (chordTextInput(input, key) && (handled || !inputWasDisabled)) {
          inputBarRef.current?.appendInput(input);
        }
        return;
      }
    }

    // Ctrl+C is owned here even over foreground surfaces. We render with
    // exitOnCtrlC: false (see runChatTui), so Ink neither auto-exits nor filters
    // Ctrl+C out of useInput. Draft discard is the App's half; everything past
    // it is the mount's SIGINT policy, wired through the required `onCtrlC`.
    // A background draft never consumes Ctrl+C: only the focused input, the
    // one registered with the draft registry, discards.
    if (isCtrlInput(input, key, 'c')) {
      if (formBusy) {
        formProgress.cancel();
      } else if (!activeDraftRegistry.discard()) {
        props.onCtrlC();
      }
      return;
    }

    // Ctrl-Z suspends like a classic line-mode program would. Works over
    // foreground surfaces for the same reason Ctrl-C does: process-level
    // job control must not depend on which pane owns the keyboard.
    if (isCtrlInput(input, key, 'z')) {
      suspend();
      return;
    }

    if (childListFocused && !foregroundOpen) {
      if (key.tab) focusChildList(false);
      return;
    }

    // Everything below stands down while a modal/form/input overlay owns the
    // keyboard.
    if (!focusShortcutsActive) return;

    if (isCtrlInput(input, key, 't')) {
      if (activeRunId) openTranscriptReader(activeRunId);
      return;
    }

    if (isCtrlInput(input, key, 'o')) {
      if (activeRunId && scriptAvailable.get()) openScriptPopup(activeRunId);
      return;
    }

    // Tab transfers keyboard ownership from the input to the child list;
    // Shift-Tab is the input's (a message held for the turn's end).
    if (key.tab && !key.shift) {
      focusChildList(true);
      return;
    }

    // Esc/Alt 1-9 focuses a run directly in the persistent list order.
    const metaInput = metaChordInput(input, key);
    if (metaInput) {
      handleMetaShortcut(metaInput);
      return;
    }

    // Bare Escape leaves the visited run. It is deferred even where it has
    // nowhere to go, so an `Esc 1..9` chord on the root still resolves;
    // `handleBareEscape` checks again when the timer fires.
    if (key.escape && activeRunId !== undefined && appOwnsEscape()) {
      deferOrHandleBareEscape(activeRunId);
    }
  });

  return (
    <ActiveDraftScope registry={activeDraftRegistry}>
      <ConversationRegion
        columns={columns}
        inputBarVisible={inputBarVisible}
        scrollback={props.scrollback}
        footer={
          <>
            <InputBar
              controlRef={inputBarRef}
              holdsKeystroke={holdsKeystroke}
              draft={props.draft}
              onSubmit={props.onSubmit}
              onTakeBack={props.onTakeBack}
              collapseWhenDisabled={!inputBarVisible}
              disabledMessage={inputDisabledMessage}
              disabled={inputDisabled}
              history={props.history}
              keyboardActive={!childListFocused}
            />
            <StatusBar
              chatInputAvailable={
                !childInputHidden && unavailable === undefined
              }
              foregroundInputActive={
                foregroundOpen || reverseSearchOpen || slashPaletteOpen
              }
            />
          </>
        }
        foreground={foregroundSurface}
        rows={rows}
        onFocusSession={focusSession}
        onStopRun={stopChild}
      />
    </ActiveDraftScope>
  );
}
