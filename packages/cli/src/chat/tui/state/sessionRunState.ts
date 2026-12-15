import { computed } from '@lit-labs/signals';
import { Deferred, Effect } from 'effect';

import {
  runViewOf,
  isInterrupted,
  type RunId,
  type RunView,
} from '@texra-ai/worldline/schemas';
import { CliExitCode } from '@cli/runtime/platform/exitCodes';
import { runOutcomeExitCode } from '@cli/runtime/headless/terminalStatus';

import { chatField, rootRunId, sessionViewFailure } from './cliState';
import { sessionView } from './sessionView';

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
       *  meanwhile waits for it, then lands on the root the chat holds, and
       *  a message typed meanwhile goes to that run. */
      readonly launched: Deferred.Deferred<RunId | null>;
    }
  | {
      /** Ended without a run, or its root's result could not be read: the
       *  code the chat exits with unless a later root replaces it (a
       *  refused resume is a usage error, a failed launch an agent error,
       *  a resume with nothing to resume a usage error, a program run's
       *  resume a success). */
      readonly exitCode: CliExitCode;
    };

/** How a root launch ended: the session holds its run, or it has none and
 *  the chat exits with `exitCode`. */
type LaunchEnd = { readonly runId: RunId } | { readonly exitCode: CliExitCode };

/** How the chat leaves, once decided: on its own (`/exit`, a Ctrl-C with
 *  nothing to stop), or on a signal with that signal's exit code. */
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
  runViewOf(sessionView().get(), rootRunId.get());

/** The root waits between turns in a launch the session holds. */
const rootWaiting = (): boolean => {
  const root = rootRun();
  return (
    launchInFlight() === undefined &&
    root?.holder === 'here' &&
    root.position === 'waiting'
  );
};

/** Whether a Ctrl-C stops the root run: a launch on its way, or a root the
 *  session holds that is not waiting between turns. Read by the SIGINT
 *  handler, the status bar's Ctrl-C hint and the terminal title. */
export const canStopRootRun = computed((): boolean => {
  if (launchInFlight() !== undefined) return true;
  const root = rootRun();
  return root?.holder === 'here' && root.position !== 'waiting';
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
    if (root.outcome !== null) return runOutcomeExitCode(root.outcome);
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
    return launchInFlight() === undefined && rootRun()?.holder !== 'here';
  }

  /**
   * Claim the root launch: the check that no root run is in flight and the
   * claim are one synchronous step, so no other launch, resume or taken-up
   * root lands between them, and a message typed while the claimant still
   * chooses its model already sees it. Undefined when a root run is in
   * flight. The claimant ends it with {@link endLaunch}.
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

  /** A root the session resumed on its own becomes the chat's, unless a
   *  launch is on its way or another root of the chat is live here: either
   *  is newer than the resume and keeps the chat. Taken up, it replaces the
   *  latest launch, whose end no longer decides the exit. Answers whether it
   *  was taken up. */
  takeUpRoot(runId: RunId): boolean {
    if (launchInFlight() !== undefined) return false;
    const root = rootRun();
    if (root !== undefined && root.id !== runId && root.holder === 'here')
      return false;
    rootLaunch.set(undefined);
    rootRunId.set(runId);
    return true;
  }

  /** Model selection is open with no root in flight, or while the root
   *  waits between turns, where the switch reaches the live run. */
  canSelectModel(): boolean {
    return this.canStartRootRun() || rootWaiting();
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
