import { computed } from '@lit-labs/signals';

import { Iterable } from 'effect';

import {
  heldRuns,
  inRunTree,
  isWorking,
  stripControlCharacters,
} from '@texra-ai/worldline/schemas';
import { osc } from '@cli/runtime/terminal/ansiEscapes';
import { TITLE_SPINNER_FRAMES } from '@cli/tui/ui/glyphs';
import { loadingFrameAt } from '@cli/tui/ui/LoadingIndicator';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import { subscribeToClock } from '@cli/tui/useLiveNowMs';
import {
  formatSessionTitle,
  type SessionTitleStyle,
} from '@ui/copy/sessionTitle';
import { subscribeToSignalChanges } from '@texra/shared/signals';
import { projectName } from '@texra/shared/session/hostSnapshot';

import { rootRunId } from './state/cliState';
import { listing } from './state/sessionView';
import { attentionRequests } from './state/approvalQueue';
import { writeOsc } from './notifications/terminalNotifier';
import { canStopRootRun } from './state/sessionRunState';
import type { SessionTitleState } from '@texra-ai/worldline/schemas';

/** A terminal tab is a few characters wide beside its siblings: the brand
 *  mark, and a state marker read off the TUI's own glyphs (the first spin
 *  frame, the warning tone's marker a request is painted with). */
const TERMINAL_TAB_TITLE: SessionTitleStyle = Object.freeze({
  brand: '{T}',
  separator: '·',
  markerSeparator: ' ',
  marker: Object.freeze({
    idle: undefined,
    running: TITLE_SPINNER_FRAMES[0],
    approval: TONE_PAINT.warning.marker,
  }),
});

/** Project-aware terminal title, optionally annotated with live TUI state. */
function terminalTitleText(
  cwd: string,
  state: SessionTitleState = 'idle',
  activityDetail?: string,
): string {
  // Directory names can contain characters that would prematurely terminate
  // the OSC string (a stray BEL/ESC) or that some terminals in 8-bit mode
  // still interpret as escape-sequence introducers (the C1 range, e.g. 0x9d
  // as an 8-bit OSC); strip both C0 and C1 controls so a weird folder name
  // can't inject terminal escape sequences into the title.
  return formatSessionTitle(stripControlCharacters(projectName(cwd)), state, {
    detail: activityDetail,
    style: TERMINAL_TAB_TITLE,
  });
}

const terminalTitleState = computed((): SessionTitleState => {
  if (attentionRequests.get().length > 0) return 'approval';
  if (canStopRootRun.get()) return 'running';
  const view = listing.get();
  const root = rootRunId.get();
  return Iterable.some(
    heldRuns(view),
    (run) => isWorking(run) && inRunTree(view, run, root),
  )
    ? 'running'
    : 'idle';
});

export interface TerminalTitleController {
  /** Show the idle title and stop following the TUI's state. */
  readonly suspend: () => void;
  /** Follow the TUI's state again. */
  readonly resume: () => void;
}

/** Keep the terminal title synchronized with existing TUI state. */
export function installTerminalTitleUpdates(
  cwd: string,
): TerminalTitleController {
  let lastTitle: string | undefined;
  let stopSharedTick: (() => void) | undefined;
  /** The title's subscription to the TUI's state, while it follows it. */
  let unsubscribe: (() => void) | undefined;
  const stopRunningAnimation = (): void => {
    stopSharedTick?.();
    stopSharedTick = undefined;
  };
  /** False when the terminal takes no OSC title, so nothing animates it. */
  const updateTitle = (title: string): boolean => {
    if (title === lastTitle) return true;
    if (!writeOsc(osc(`0;${title}`))) return false;
    lastTitle = title;
    return true;
  };
  // Frame is derived from the shared clock's time via `loadingFrameAt`, the
  // same 1 Hz rotation `LoadingIndicator` and the status bar use, so the tab
  // title joins the shared clock instead of running its own interval.
  const runningTitle = (nowMs: number): string =>
    terminalTitleText(
      cwd,
      'running',
      loadingFrameAt(nowMs, TITLE_SPINNER_FRAMES),
    );
  const startRunningAnimation = (): void => {
    if (stopSharedTick !== undefined || !updateTitle(runningTitle(Date.now())))
      return;
    stopSharedTick = subscribeToClock((nowMs) =>
      updateTitle(runningTitle(nowMs)),
    );
  };
  const synchronize = (): void => {
    const state = terminalTitleState.get();
    if (state === 'running') {
      startRunningAnimation();
      return;
    }
    stopRunningAnimation();
    updateTitle(terminalTitleText(cwd, state));
  };
  const resume = (): void => {
    unsubscribe ??= subscribeToSignalChanges([terminalTitleState], synchronize);
    synchronize();
  };
  resume();

  return {
    suspend: () => {
      unsubscribe?.();
      unsubscribe = undefined;
      stopRunningAnimation();
      updateTitle(terminalTitleText(cwd));
    },
    resume,
  };
}
