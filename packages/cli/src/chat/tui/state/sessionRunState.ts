import { computed, signal } from '@lit-labs/signals';
import { Array as Arr, Deferred, Effect, HashMap } from 'effect';

import {
  acceptsFollowUp,
  isChildRun,
  outcomeOf,
  RUN_OUTCOME,
  runViewOf,
  transcriptOf,
  isInterrupted,
  type RunId,
  type RunView,
  isHeld,
} from '@texra-ai/worldline/schemas';
import { CliExitCode } from '@cli/runtime/platform/exitCodes';
import { runOutcomeExitCode } from '@cli/runtime/headless/terminalStatus';
import { safeTerminalText } from '@cli/runtime/terminal/terminalText';
import { SETUP_AGENT_NAME } from '@texra/agent/entryAgent';
import { runCodingAgent } from '@texra/tools/agentCli/externalAgents';
import { Bot } from '@texra/tools/CoordinateTool';
import { MAP_PROJECT_STEP } from '@ui/copy/nextSteps';

import {
  chatField,
  rootRunId,
  selectedRunId,
  sessionMeta,
  sessionViewFailure,
} from './cliState';
import { listing, sessionView } from './sessionView';
import type { InputDraft } from '../input/draftAttachments';

/**
 * The chat's latest root launch, a fresh run or a resume, while it says
 * something the session view does not: it is on its way to the session, or
 * it ended without a run. Once the session holds its run there is none:
 * `rootRunId` names the run and the session view says how it stands.
 * Held in a signal, not in `TuiSession` fields, so renders read it
 * reactively instead of calling impure session closures that memoized
 * renders would cache stale.
 */
export type RootLaunch =
  | {
      /** On its way. Done once the session holds the launch's run, with
       *  its id, or the launch ended without one, with null: a stop asked
       *  meanwhile waits for it, then lands on the root the chat holds. */
      readonly launched: Deferred.Deferred<RunId | null>;
    }
  | {
      /** Ended without a run, or its root's result could not be read: the
       *  code the chat exits with unless a later root replaces it (a
       *  refused resume is a usage error, a failed launch an agent error,
       *  a resume with nothing to resume a usage error). */
      readonly exitCode: CliExitCode;
    };

/** How a root launch ended: the session holds its run, or it has none and
 *  the chat exits with `exitCode`. */
type LaunchEnd = { readonly runId: RunId } | { readonly exitCode: CliExitCode };

/** How the chat leaves, once decided: on its own (`/exit`, a second
 *  Ctrl-C), or on a signal with that signal's exit code. */
export type ChatExit =
  | { readonly kind: 'graceful' }
  | { readonly kind: 'signal'; readonly exitCode: number };

const rootLaunch = chatField('rootLaunch');

/** What the launch on its way to the session ends, if one is. */
const launchInFlight = (): Deferred.Deferred<RunId | null> | undefined => {
  const launch = rootLaunch.get();
  return launch !== undefined && 'launched' in launch
    ? launch.launched
    : undefined;
};

/** The chat's root run as the session view shows it. */
const rootRun = (): RunView | undefined =>
  runViewOf(listing.get(), rootRunId.get());

/**
 * The run on screen when it is not the chat's own task: one of its agents,
 * or another task opened from the agent list. Its history is what the
 * terminal shows, what is typed goes to it, and Esc leaves it.
 */
export const visitedRun = computed((): RunView | undefined => {
  const run = runViewOf(listing.get(), selectedRunId.get());
  if (run === undefined || isChildRun(run)) return run;
  // A launch selects its run before that run becomes the root.
  return run.id === rootRunId.get() || launchInFlight() !== undefined
    ? undefined
    : run;
});

/** The draft of each message this chat sent, by the id its run queued it
 *  under: taken back, it returns with its attachments and skills. */
const sentDrafts = signal<ReadonlyMap<string, InputDraft>>(new Map());

/** Keep the draft of a message a run accepted, and drop those of messages
 *  that have left every queue. */
export function keepSentDraft(id: string, draft: InputDraft): void {
  const drafts = sentDrafts.get();
  const kept = new Map<string, InputDraft>();
  if (drafts.size > 0)
    for (const run of HashMap.values(listing.get().runs))
      for (const { followUpId } of run.queuedFollowUps) {
        const waiting = drafts.get(followUpId);
        if (waiting) kept.set(followUpId, waiting);
      }
  sentDrafts.set(kept.set(id, draft));
}

/** Forget a draft that is on its way back to the input, so a second key
 *  takes back the message before it. */
export function forgetSentDraft(id: string): void {
  const drafts = new Map(sentDrafts.get());
  drafts.delete(id);
  sentDrafts.set(drafts);
}

/** A message this chat sent that its run has yet to read. */
export interface WaitingMessage {
  readonly runId: RunId;
  readonly id: string;
  readonly draft: InputDraft;
}

/** The messages this chat has waiting for `run`, oldest first. */
export const waitingMessages = (
  run: RunView | undefined,
): readonly WaitingMessage[] => {
  const drafts = sentDrafts.get();
  if (run === undefined) return [];
  return run.queuedFollowUps.flatMap(({ followUpId: id }) => {
    const draft = drafts.get(id);
    return draft === undefined ? [] : [{ runId: run.id, id, draft }];
  });
};

/** The run on screen, which what is typed goes to. */
const runOnScreen = (): RunView | undefined =>
  visitedRun.get() ?? runViewOf(listing.get(), rootRunId.get());

/** The newest message waiting for the run on screen: what ↑ takes back. */
export const newestWaiting = computed(() =>
  waitingMessages(runOnScreen()).at(-1),
);

/** The next steps the run on screen offers: what ↓ steps through first. Before
 *  the first message, the one that starts from nothing: not in a setup or Bot
 *  chat, which have work of their own, nor with a coding agent, which keeps
 *  no project memory. */
export const suggestedFollowUps = computed(
  () => {
    const run = runOnScreen();
    if (run) return run.suggestedFollowUps.map(safeTerminalText);
    const { chat } = sessionMeta.get();
    return rootRunId.get() === undefined &&
      launchInFlight() === undefined &&
      chat.tools.includes('write_file') &&
      chat.label !== SETUP_AGENT_NAME &&
      !Bot.declared(chat)
      ? [MAP_PROJECT_STEP]
      : [];
  },
  { equals: Arr.makeEquivalence(Object.is) },
);

/** Those it offered before and the person has not sent: what ↓ steps
 *  through after them. */
export const earlierSuggestions = computed(
  () => {
    const suggested =
      transcriptOf(sessionView().get(), runOnScreen()?.id)?.suggested ?? [];
    const now = suggestedFollowUps.get();
    return suggested
      .map(safeTerminalText)
      .filter((message) => !now.includes(message));
  },
  { equals: Arr.makeEquivalence(Object.is) },
);

/** The name a run goes by in the chat: `main` for the chat's own task, an
 *  agent's label, and another task's title. */
export function runLabelOf(run: RunView): string {
  if (isChildRun(run)) return run.label;
  return run.id === rootRunId.get() ? 'main' : run.title;
}

/** The root waits between turns in a launch the session holds. */
const rootWaiting = (): boolean => {
  const root = rootRun();
  return (
    launchInFlight() === undefined &&
    root?.standing.kind === 'waiting' &&
    root.standing.held
  );
};

/** Whether a Ctrl-C stops the root run: a launch on its way, or a root the
 *  session holds that is not waiting between turns. Read by the SIGINT
 *  handler, the status bar's Ctrl-C hint and the terminal title. */
export const canStopRootRun = computed((): boolean => {
  if (launchInFlight() !== undefined) return true;
  const root = rootRun();
  return root?.standing.kind === 'created' || root?.standing.kind === 'running';
});

/**
 * Root-run state of one chat TUI session: the launch in {@link rootLaunch},
 * and the run-control questions the exit paths and slash commands ask, read
 * live from it and the session view.
 */
export class TuiSession {
  /** Its runs run in the background service, whose view also holds other
   *  terminals' conversations, so leaving the chat never ends one. */
  readonly runsElsewhere: boolean;

  /** A new session starts with no launch. */
  constructor(runsElsewhere = false) {
    this.runsElsewhere = runsElsewhere;
    rootLaunch.set(undefined);
  }

  /** The chat's one exit, once an exit path decided it: its result is the
   *  code the chat ends with. While it is set the chat is leaving: a message
   *  typed now goes back to the input, and a run that fails now says
   *  nothing. */
  exited: Promise<CliExitCode> | undefined;

  /** The chat's exit code: a dead session view is a failure on every exit
   *  path; then a launch that ended without a run says it; a chat that
   *  ran nothing succeeds; otherwise the outcome the root's `run.end`
   *  stored decides. A root with no stored outcome succeeds only while it
   *  waits between turns or runs on in the service the chat leaves: one
   *  missing from the view, or interrupted with nothing driving it, lost its
   *  end (its result arrives only once the view shows that end). */
  get exitCode(): CliExitCode {
    if (sessionViewFailure.get() !== undefined) return CliExitCode.AgentError;
    const launch = rootLaunch.get();
    if (launch !== undefined && 'exitCode' in launch) return launch.exitCode;
    if (rootRunId.get() === undefined) return CliExitCode.Success;
    const root = rootRun();
    if (root === undefined || isInterrupted(root))
      return CliExitCode.AgentError;
    if (root.standing.kind === 'ended')
      return runOutcomeExitCode(root.standing.outcome);
    return this.isResumableIdle()
      ? CliExitCode.Success
      : CliExitCode.AgentError;
  }

  /** The launch on its way to the session: what a stop waits for. */
  get launched(): Deferred.Deferred<RunId | null> | undefined {
    return launchInFlight();
  }

  /** No launch is on its way and the session holds no root of the chat:
   *  a message starts a fresh run, and the agent can change. */
  canStartRootRun(): boolean {
    const root = rootRun();
    return launchInFlight() === undefined && !(root && isHeld(root));
  }

  /** The root the next message continues, if any: one the session holds,
   *  stopping or not, one the user stopped, or a coding agent's thread
   *  between turns. With none, a message starts a fresh run. */
  continuedRoot(): RunView | undefined {
    const root = rootRun();
    return root !== undefined &&
      (isHeld(root) ||
        ((outcomeOf(root) === RUN_OUTCOME.CANCELLED ||
          runCodingAgent(root.identity) !== undefined) &&
          acceptsFollowUp(root)))
      ? root
      : undefined;
  }

  /**
   * Claim the root launch: the check that no root run is in flight and the
   * claim are one synchronous step, so no other launch or resume
   * lands between them. Undefined when a root run is in flight. The claimant ends it with {@link endLaunch}.
   */
  claimLaunch(): Deferred.Deferred<RunId | null> | undefined {
    if (!this.canStartRootRun()) return undefined;
    const launched = Deferred.makeUnsafe<RunId | null>();
    rootLaunch.set({ launched });
    return launched;
  }

  /** The launch `launched` reached its end: the session holds its run,
   *  which becomes the chat's root, or it has none. Only its first end
   *  counts, and only while it is still the chat's latest launch. */
  endLaunch(launched: Deferred.Deferred<RunId | null>, end: LaunchEnd): void {
    if (launchInFlight() === launched) {
      if ('runId' in end) rootRunId.set(end.runId);
      rootLaunch.set('runId' in end ? undefined : end);
    }
    // Last: the fibers waiting on the launch resume inside this call, and
    // they read the root it names. A launch already ended keeps its answer.
    Deferred.doneUnsafe(
      launched,
      Effect.succeed('runId' in end ? end.runId : null),
    );
  }

  /** The root `runId`'s result could not be read (its connection died, or
   *  its end was lost): the chat exits as a failure, unless a later root
   *  replaces it, whatever a view that stopped updating still shows. A
   *  launch on its way is that later root, so it is left to end. */
  rootFailed(runId: RunId): void {
    if (rootRunId.get() !== runId || launchInFlight() !== undefined) return;
    rootLaunch.set({ exitCode: CliExitCode.AgentError });
  }

  /** A message continuing the current conversation supersedes the
   *  previous exit code. A later launch keeps the chat. */
  continueRoot(runId: RunId): boolean {
    if (launchInFlight() !== undefined || rootRunId.get() !== runId)
      return false;
    rootLaunch.set(undefined);
    return true;
  }

  /** Model selection is closed only while a launch is on its way: there is
   *  no run yet to take the switch, and the launch already has its model.
   *  What a run can switch to, and when it takes it, the session decides. */
  canSelectModel(): boolean {
    return launchInFlight() === undefined;
  }

  /**
   * On exit, a tool-use session suspended at a wait (idle/WAITING) is not
   * stopped the way a Ctrl-C stops a turn, and the exit needs no second
   * Ctrl-C. The session's close writes nothing for it: the run is left as
   * its rows stand and reads as waiting at the next open, where its next
   * message continues it.
   */
  isResumableIdle(): boolean {
    // The service holds the task: the chat leaves it as it is, any time.
    return this.runsElsewhere || rootWaiting();
  }
}
