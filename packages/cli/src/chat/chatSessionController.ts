// Chat-session controller: owns run start/resume/stop state-change
// orchestration and the composer's submit path for the CLI chat session.
// Host-neutral (no Ink/TUI rendering dependencies): the Ink component
// consumes narrow commands exposed here.

import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  Option,
  Scope,
  Result,
  Semaphore,
  Stream,
  SubscriptionRef,
} from 'effect';

import type { RunHandle, Session, Notices } from '@texra-ai/worldline';
import {
  presentRunFailure,
  type ProcessRuntime,
  type ProcessServices,
} from '@texra-ai/worldline/host';
import {
  runViewOf,
  type RuntimeCommand,
  type RunIdentity,
  type RunView,
  type AgentConfig,
  type AgentConfigPayload,
  generateRunId,
  programOf,
  RUN_OUTCOME,
  type RunId,
  acceptsFollowUp,
  toErrorMessage,
  isHeld,
  outcomeOf,
} from '@texra-ai/worldline/schemas';
import { CliExitCode } from '@cli/runtime/platform/exitCodes';
import {
  CliUsageError,
  launchApproval,
} from '@cli/runtime/platform/cliContext';
import { readResumeSetup } from '@cli/runtime/history';
import { resumeRun } from '@texra/controllers/session/runActionPolicy';
import { createHostRunActions } from '@texra/controllers/session/hostRunActions';
import { runCodingAgent } from '@texra/tools/agentCli/externalAgents';
import { decodeLaunchConfig } from '@texra/controllers/session/launchConfig';
import {
  isRequestRejection,
  type RequestRejection,
} from '@texra/controllers/session/hostCallFailure';
import { requestErrorText } from '@ui/copy/requestErrors';
import { selectChatModel } from './tui/commands/handlers/slashContext';
import type { ScopeRunner } from './scopeRunner';
import {
  focusRun,
  rootRunId,
  patchSessionMeta,
  sessionMeta as sessionMetaSignal,
  setTransientNotice,
} from './tui/state/cliState';
import {
  forgetSentDraft,
  keepSentDraft,
  newestWaiting,
  type TuiSession,
  visitedRun,
  type WaitingMessage,
  waitingMessages,
} from './tui/state/sessionRunState';
import {
  oneShotResumeNotice,
  type ResumeInvocation,
} from '../runtime/resumeCommand';
import { listing, sessionView } from './tui/state/sessionView';
import { subscribeToSignalChanges } from '@texra/shared/signals';
import {
  createTuiHostInteractions,
  presentInTranscript,
} from './tui/state/subscribeApprovals';
import { chatOf, SELECTED_TASK_GONE } from '@texra/shared/session/surface';
import {
  appendLocalErrorTranscript,
  appendLocalNotice,
  appendLocalRequestRejection,
  appendLocalUserTranscript,
  clearLocalTranscript,
  moveLocalTranscriptToRun,
  reportRequestDefect,
} from './tui/state/transcript';
import type { ApprovalPolicy } from '@texra-ai/worldline/schemas';
import {
  EMPTY_DRAFT,
  type SubmittedDraft,
  restoreDraft,
  withSkill,
  type InputDraft,
} from './tui/input/draftAttachments';
import type { ModelConnection } from './tui/modelConnection';
import type { SettingsStores } from '@texra-ai/worldline/plugins';

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

/**
 * The recovery tail every run/resume program below shares. A typed failure
 * from a host call and a throw from the imperative body alike reach
 * `recover` with the original value. Interruption is not
 * taken in: a fiber the runtime is tearing down is not a run failure to
 * report, and the caller's own result still sees it.
 */
const recoverRun = <A, E, R>(
  program: Effect.Effect<A, E, R>,
  recover: (error: unknown) => Effect.Effect<A>,
): Effect.Effect<A, never, R> =>
  program.pipe(
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : recover(Cause.squash(cause)),
    ),
  );

/**
 * Narrow commands the chat-session controller exposes to the Ink component.
 * Every mutation to {@link TuiSession} flows through one of these methods so
 * the Ink layer never directly mutates session run-state fields.
 */
export interface ChatSessionController {
  /**
   * Resume a suspended tool-use session by run id.
   *
   * Fire-and-forget from the Ink perspective, the returned program completes
   * when the resume resolution and the transcript's reload are complete, but the
   * continued run itself stays pending until the agent finishes or suspends.
   */
  resume(id: RunId): Effect.Effect<void, Error, ProcessServices>;

  /** Resume a task beside the chat (a program run, `/resume all`'s
   *  interrupted ones): it joins the agent list, and the chat keeps its own
   *  conversation. A failed launch is shown here; a rejection is the
   *  caller's to word. */
  resumeTask(id: RunId): Effect.Effect<void, RequestRejection, ProcessServices>;

  /** Stop the root run as the user: its remote background work is
   *  cancelled with it, and the messages this chat queued for it return to
   *  the input. */
  stop(): void;

  /** Bring the newest message this chat queued for the run on screen back
   *  into the input. False when none is waiting. */
  takeBack(): boolean;

  /**
   * A message the composer submits (a slash command is the chat's to
   * dispatch first): the first instruction of a fresh root run, or a `followUp.send` request onto the
   * focused run or the conversation's root, which the session continues if
   * the user stopped it.
   */
  submit(
    message: SubmittedDraft,
    holdUntil?: 'turn',
  ): Effect.Effect<void, Error, ProcessServices>;
  /** Succeeds once every message submitted so far has been sent, or has
   *  started its run. */
  readonly submitted: Effect.Effect<void>;
  /** Activate a skill, by name, for the next submitted message. */
  activateSkill(name: string): void;
  /** Drop every activated skill. */
  clearPendingSkills(): void;
}

interface ChatSessionControllerInit {
  /** Mutable session state the controller owns. */
  readonly session: TuiSession;

  /** The chat's session, here or in the background service: its runs are
   *  launched and resumed, its requests land and its view is read there,
   *  and the chat's host attaches to it. */
  readonly runSession: Session;
  readonly attach: Session['attach'];

  /** How the user invoked this CLI, for the commands a notice names. */
  readonly invocation: ResumeInvocation;

  /** The runner of the chat's scope: the host attachment and the
   *  resumed-root watch close with it, which the exit drain awaits. */
  readonly chat: ScopeRunner;

  /** The runner of the process's shutdown scope: the work that outlives a
   *  turn (run actions, sends, resumed roots) runs there, so every exit
   *  path, signal or graceful, awaits it. */
  readonly untilShutdown: ScopeRunner;

  readonly cwd: string;
  /** The setting slots, threaded from the `CliPlatformServices` the chat
   *  entry point already holds rather than looked up again here. */
  readonly stores: SettingsStores;
  /** The process runtime, for a stop alone: Ctrl-C asks for one, and a
   *  second Ctrl-C leaves the process at once, closing the shutdown scope
   *  before a fiber it held could land the request. */
  readonly runtime: ProcessRuntime;
  /** The policy the chat asked for itself (its flag, then `/approval`),
   *  which each launch carries (`launchApproval`); none follows the
   *  project's. */
  readonly approvalPolicy: () => ApprovalPolicy | undefined;
  /** The composer's draft: the skills a message takes, and where a message
   *  the session does not take goes back to. */
  readonly draft: SubscriptionRef.SubscriptionRef<InputDraft>;
  /** Chat messages wait here until a model is connected. */
  readonly modelConnection: ModelConnection;
}

/** How a submitted message ended: with the session (or a fresh run), or
 *  back in the input, naming why when there is a reason. */
type MessageResult = { readonly kind: 'sent' } | Returned;
type Returned = { readonly kind: 'returned'; readonly reason?: string };

const SENT: MessageResult = Object.freeze({ kind: 'sent' });
const returned = (reason?: string): Returned => ({
  kind: 'returned',
  ...(reason !== undefined ? { reason } : {}),
});

export function createChatSessionController(
  init: ChatSessionControllerInit,
): ChatSessionController {
  const {
    session,
    runSession,
    chat,
    untilShutdown,
    cwd,
    stores,
    runtime,
    draft,
    modelConnection,
  } = init;
  /** Issue one request to the session's runtime and read its Effect result
   *  as the response: the rejection text, or undefined on success. */
  const request = (req: RuntimeCommand): Effect.Effect<string | undefined> =>
    runSession.request(req).pipe(
      Effect.match({
        onFailure: requestErrorText,
        onSuccess: () => undefined,
      }),
    );

  /** Publish the configuration of the conversation the TUI adopts. */
  const adoptRunConfig = (config: AgentConfig, identity?: RunIdentity): void =>
    patchSessionMeta({
      chat: chatOf(config),
      model: config.model,
      ...(identity
        ? {
            modelSource: 'history',
            externalAgent: runCodingAgent(identity),
          }
        : {}),
    });

  // -----------------------------------------------------------------------
  // Internal helpers
  // -----------------------------------------------------------------------

  // The chat's notices, where the hosts' run actions present a failure: a
  // transcript row, as the attached host presents the session's. Nothing is
  // shown once the chat is leaving.
  const notices: Notices = {
    emit: (event, payload) =>
      Effect.sync(() => {
        if (!session.exited) presentInTranscript[event](payload);
      }),
  };
  const showFailure = (error: unknown) => presentRunFailure(notices, error);
  // A held run's own failure (its end could not be read) fails the chat's
  // exit and says so, only while it is still the chat's root and the user
  // did not stop it.
  const reportHeldRunFailure = (
    runId: RunId,
    error: unknown,
  ): Effect.Effect<void> =>
    Effect.suspend(() => {
      if (rootRunId.get() !== runId) return Effect.void;
      const run = runViewOf(listing.get(), runId);
      if (run && outcomeOf(run) === RUN_OUTCOME.CANCELLED) return Effect.void;
      session.rootFailed(runId);
      return showFailure(error);
    });

  // One interaction host for the chat session's lifetime, as the extension
  // and desktop attach theirs. The session routes every request to its last
  // attachment, so a background child of an earlier turn keeps an answerable
  // approval path after its root finalizes, with no per-turn generation.
  const interactions = createTuiHostInteractions({
    requests: runSession,
    chat,
  });
  // Attached to the chat's session for its lifetime: here, its requests'
  // host; in the service, one of its project's windows, whose notices its
  // tasks raise here.
  // The attachment closes after the interactions are disposed.
  chat.sync(
    Effect.gen(function* () {
      const attached = yield* Scope.fork(chat.scope);
      yield* Effect.addFinalizer(() => Effect.sync(interactions.dispose));
      yield* init
        .attach(interactions)
        .pipe(Scope.provide(attached), Effect.forkScoped);
    }),
  );

  // The terminal's binding of the hosts' one run-action body. A run is
  // taken up by the path that launched it (the root launch adopts its run;
  // a task resumed beside the chat joins the agent list).
  const runActions = createHostRunActions({
    session: runSession,
    present: notices,
    launched: () => Effect.void,
  });

  // -----------------------------------------------------------------------
  // The root launch
  // -----------------------------------------------------------------------

  /** Done once the chat's view shows `runId` held here. */
  const shownHeld = (runId: RunId): Effect.Effect<void> =>
    Effect.callback<void>((resume) => {
      const shown = () => {
        const run = runViewOf(listing.get(), runId);
        return run !== undefined && isHeld(run);
      };
      if (shown()) return resume(Effect.void);
      const unsubscribe = subscribeToSignalChanges([listing], () => {
        if (shown()) resume(Effect.void);
      });
      return Effect.sync(unsubscribe);
    });

  /**
   * Hand the launch `launched` over to `run`: the launch ends, naming the
   * run, once the chat's view shows it held here or its result is in. Until
   * then the launch is still on its way, so a stop, a message and the Ctrl-C
   * hint wait for it instead of reading a view that has not caught up (a
   * service window's watch can lag the session's start). Read the result
   * once and continue waiting for it after handing over the controls.
   */
  const handOver = Effect.fnUntraced(function* (
    launched: Deferred.Deferred<RunId | null>,
    run: RunHandle,
  ) {
    const result = yield* Effect.forkChild(run.result);
    yield* Effect.raceFirst(shownHeld(run.runId), Fiber.await(result));
    session.endLaunch(launched, { runId: run.runId });
    yield* recoverRun(Effect.asVoid(Fiber.join(result)), (error) =>
      reportHeldRunFailure(run.runId, error),
    );
  });

  /**
   * Claim the chat's root launch and run `body` for it on its own fiber,
   * owned by the process's shutdown scope, as the chat's sends are; then
   * wait until the launch ends. A launch `body` leaves unended ends with
   * `unended`. Completes with whether the claim was taken: false while
   * another launch is on its way.
   */
  const claimRootLaunch = <R>(
    body: (
      launched: Deferred.Deferred<RunId | null>,
    ) => Effect.Effect<void, never, R>,
    unended: CliExitCode,
  ): Effect.Effect<boolean, never, R> =>
    // The claim and the fork of the program that ends it are one
    // uninterruptible step: an interrupted caller never leaves a launch
    // that nothing will end. Only the wait for the launch is interruptible.
    Effect.uninterruptibleMask((restore) =>
      Effect.suspend(() => {
        const launched = session.claimLaunch();
        if (launched === undefined) return Effect.succeed(false);
        return body(launched).pipe(
          Effect.ensuring(
            Effect.sync(() =>
              session.endLaunch(launched, { exitCode: unended }),
            ),
          ),
          Effect.forkIn(untilShutdown.scope),
          Effect.andThen(restore(Deferred.await(launched))),
          Effect.as(true),
        );
      }),
    );

  /**
   * The one root-run launch: claims the root launch, then prepares and
   * starts the run on its own fiber, so a message typed while the model is
   * chosen already sees the launch. `shownInstruction` goes to the
   * transcript when preparing failed before any run could show it.
   * Completes with whether the session holds the run.
   */
  const launchRootRun = <R>(
    resolveConfig: Effect.Effect<AgentConfigPayload, Error, R>,
    shownInstruction: string,
  ): Effect.Effect<boolean, never, R | ProcessServices> =>
    Effect.suspend(() => {
      let held = false;
      return claimRootLaunch((launched) => {
        const runId = generateRunId();
        // A configuration that cannot be prepared has no launch to show its
        // failure: it shows here, below the instruction it was typed for,
        // which a configuration that never resolved has not shown yet.
        const prepared = resolveConfig.pipe(
          Effect.tapError(() =>
            Effect.sync(() => appendLocalUserTranscript(shownInstruction)),
          ),
          Effect.flatMap(decodeLaunchConfig),
          Effect.tap((config) => Effect.sync(() => adoptRunConfig(config))),
          Effect.tapError(showFailure),
        );
        const launch = Effect.gen(function* () {
          const config = yield* prepared;
          // Each chat round mints a fresh root run id, so bash/tool-edit/
          // super-YOLO bypass, which is keyed per stream, would otherwise
          // reset every round even though the user is continuing the same
          // conversation. The new round continues the previous one, so bypass
          // resolution falls through to whatever the prior round had, unless
          // this round sets its own explicit value. A launch that fails is
          // shown by the run actions.
          const run = yield* runActions.runValidated(config, {
            runId,
            externalAgent: sessionMetaSignal.get().externalAgent,
            continues: rootRunId.get(),
            approval: launchApproval(init.approvalPolicy()),
          });
          held = true;
          moveLocalTranscriptToRun(run);
          focusRun(run.runId);
          yield* handOver(launched, run);
        });
        // Every typed failure was shown where it arose; a defect is shown
        // here.
        return recoverRun(launch.pipe(Effect.tapDefect(showFailure)), () =>
          Effect.sync(() =>
            session.endLaunch(launched, { exitCode: CliExitCode.AgentError }),
          ),
        );
      }, CliExitCode.Success).pipe(Effect.map(() => held));
    });

  // -----------------------------------------------------------------------
  // resume
  // -----------------------------------------------------------------------

  // The user's resume of a conversation they pick. Config is adopted once
  // the session accepted the resumed run.
  const resume = (id: RunId): Effect.Effect<void, Error, ProcessServices> =>
    claimRootLaunch((launched) => {
      const endWithout = (exitCode: CliExitCode) =>
        Effect.sync(() => session.endLaunch(launched, { exitCode }));
      const attemptResume = Effect.gen(function* () {
        const setup = yield* readResumeSetup(
          init.runSession,
          id,
          init.invocation,
        ).pipe(
          Effect.catchIf(
            (error): error is CliUsageError => error instanceof CliUsageError,
            (unusable) => Effect.succeed(unusable),
          ),
        );
        if (setup instanceof CliUsageError) {
          appendLocalErrorTranscript(setup.message);
          yield* endWithout(CliExitCode.Usage);
          return;
        }
        // A program run takes no chat: it resumes beside this one, as
        // `/resume all` resumes it, and joins the agent list.
        if (programOf(setup.config) !== null) {
          appendLocalNotice(`Resuming program run ${id}. Tab lists it.`);
          yield* endWithout(CliExitCode.Success);
          // Owned by the process's shutdown scope, as the chat's own
          // resume is: an exit interrupts a resume still on its way.
          yield* Effect.forkIn(
            runActions
              .resume(id)
              .pipe(
                Effect.catch((rejection) =>
                  Effect.sync(() => appendLocalRequestRejection(rejection, id)),
                ),
              ),
            untilShutdown.scope,
          );
          return;
        }
        const oneShot = oneShotResumeNotice(
          init.invocation,
          id,
          setup,
          init.approvalPolicy(),
        );
        if (oneShot !== undefined) {
          appendLocalErrorTranscript(oneShot);
          yield* endWithout(CliExitCode.Usage);
          return;
        }

        // The run keeps its model, so one that cannot run is said here with
        // what to do, as `texra resume` says it.
        if (!runCodingAgent(setup.identity))
          yield* selectChatModel(stores, {
            model: setup.config.model,
            reason: 'explicit-override',
          });

        // An idle CLI thread resumes on its next message. Opening it here
        // just adopts the conversation, without spending a model turn.
        const idleThread =
          runCodingAgent(setup.identity) &&
          Option.exists(
            yield* Stream.runHead(runSession.view.listingsFor([id])),
            (listing) => {
              const stored = runViewOf(listing, id);
              return (
                stored !== undefined &&
                acceptsFollowUp(stored) &&
                !isHeld(stored) &&
                stored.queuedFollowUps.length === 0
              );
            },
          );
        const run = idleThread
          ? undefined
          : yield* resumeRun(runSession, id).pipe(
              Effect.catchIf(isRequestRejection, (rejection) =>
                Effect.succeed(rejection),
              ),
            );
        if (run && isRequestRejection(run)) {
          appendLocalRequestRejection(run);
          yield* endWithout(CliExitCode.Usage);
          return;
        }
        // Keep the current chat and draft until the requested run opens.
        adoptRunConfig(setup.config, setup.identity);
        clearLocalTranscript();
        // The transcript is the view's: the TUI subscribes the run's
        // aggregate and renders `transcript.rows`.
        focusRun(id);
        if (!run) return session.endLaunch(launched, { runId: id });
        // A stop asked before this point lands on the run adopted here.
        yield* handOver(launched, run);
      });
      // A defect reaches the transcript as a failure does. The program
      // completes once the session holds the run, or the resume ended
      // without one; the run itself goes on. Every path above ends the
      // launch with its own code, so `unended` counts only for a resume
      // interrupted before it did (the chat is leaving).
      return recoverRun(attemptResume, (error) =>
        showFailure(error).pipe(
          Effect.andThen(endWithout(CliExitCode.AgentError)),
        ),
      );
    }, CliExitCode.Interrupted).pipe(
      Effect.flatMap((claimed) =>
        claimed
          ? Effect.void
          : Effect.sync(() =>
              appendLocalNotice(
                'Finish the active task before resuming a previous one.',
              ),
            ),
      ),
    );

  // -----------------------------------------------------------------------
  // stop
  // -----------------------------------------------------------------------

  /** Take one queued message out of its run and back into the input. The
   *  two are one step: a message out of the queue is always in the input.
   *  Answers why the run kept it. */
  const returnQueued = ({ runId, id, draft: message }: WaitingMessage) => {
    forgetSentDraft(id);
    return Effect.uninterruptible(
      Effect.tap(request({ kind: 'followUp.remove', runId, id }), (rejection) =>
        rejection === undefined ? returnToInput(message) : Effect.void,
      ),
    );
  };
  const takeBack = (): boolean => {
    const newest = newestWaiting.get();
    if (!newest) return false;
    untilShutdown.fork(
      Effect.map(returnQueued(newest), (rejection) => {
        if (rejection !== undefined) setTransientNotice(rejection);
      }),
    );
    return true;
  };

  /** A launch hands over once its holder is visible or the run has
   *  already ended. Only the former needs a stop. */
  const stopRoot = Effect.fnUntraced(function* (runId: RunId | null) {
    const { listing, historyId } = runSession.view.current();
    const run = runViewOf(listing, runId);
    if (!historyId || !run || !isHeld(run)) return;
    const rejection = yield* request({
      kind: 'run.stop',
      runId: run.id,
      target: { historyId, createdAt: run.createdAt },
      reason: 'user',
    });
    // An answer cut mid-sentence otherwise reads as the whole one.
    // `/clear` also stops the old run, and has started a new chat by now.
    if (rejection === undefined && rootRunId.get() === run.id)
      appendLocalNotice('Stopped.', run.id);
    // In the order they were typed. The run may have read one already.
    for (const message of waitingMessages(
      runViewOf(runSession.view.current().listing, runId),
    ))
      yield* returnQueued(message);
  });
  const stop = (): void => {
    const launched = session.launched;
    runtime.runFork(
      launched === undefined
        ? stopRoot(rootRunId.get() ?? null)
        : Effect.flatMap(Deferred.await(launched), stopRoot),
    );
  };

  /** A fresh root run of the chat's agent on the model it selects now,
   *  with the skills the user activated for its instruction. */
  const startSession = (
    instruction: string,
    mediaFiles: readonly string[],
    skills: readonly string[],
  ): Effect.Effect<boolean, never, ProcessServices> =>
    launchRootRun(
      Effect.gen(function* () {
        const meta = sessionMetaSignal.get();
        const selection = meta.externalAgent
          ? meta
          : yield* selectChatModel(stores, {
              model: meta.model,
              reason: meta.modelSource,
            });
        return {
          ...meta.chat,
          model: selection.model,
          instruction,
          ...(skills.length > 0 && { skills: [...skills] }),
          workingDirectory: cwd,
          ...(mediaFiles.length > 0 ? { mediaFiles: [...mediaFiles] } : {}),
        } satisfies AgentConfigPayload;
      }),
      instruction,
    );

  // Where each message goes is decided one at a time, in the order typed,
  // so a message typed while the chat starts its run waits until the
  // session holds that run. The send itself runs outside: the session keeps
  // a run's messages in order.
  const inOrder = Semaphore.makeUnsafe(1).withPermit;
  // The sends in flight, which a graceful exit waits for.
  const sending = untilShutdown.sync(FiberSet.make<MessageResult>());

  /**
   * Send `line`, the text of `message`, to `recipient`.
   * The session decides everything about the
   * message: whether the run takes it, waiting for a run that is stopping
   * to finish, and resuming a run that is not running. `continuing`: the
   * message may continue `target`, the root: a root the session does not
   * hold, or the held root once the session answers that it queued the
   * message (the run was stopping, so the session resumes it).
   */
  const sendMessage = Effect.fn('sendMessage')(function* (
    recipient: RunView | undefined,
    historyId: string | undefined,
    continuing: boolean,
    message: InputDraft,
    line: string,
    media: SubmittedDraft['media'],
    holdUntil: 'turn' | undefined,
  ) {
    const { skills } = message;
    if (!recipient || !historyId) return returned(SELECTED_TASK_GONE);
    const { id: target, createdAt } = recipient;
    const wasHeld = isHeld(recipient);
    // The request and its presentation are one uninterruptible step: a
    // request that committed is always followed by its notice.
    return yield* Effect.uninterruptible(
      Effect.gen(function* () {
        const outcome = yield* runSession
          .request({
            kind: 'followUp.send',
            runId: target,
            target: { historyId, createdAt },
            text: line,
            skills: skills.length > 0 ? [...skills] : undefined,
            media: media.length > 0 ? media : undefined,
            holdUntil,
          })
          .pipe(
            Effect.match({
              onFailure: (error) => returned(requestErrorText(error)),
              onSuccess: (value) => ({ kind: 'sent' as const, value }),
            }),
            // `match` recovers only the typed rejection; a defect is read the
            // way `SessionBridge` answers `Internal`: logged and worded.
            // Teardown mid-send is not a verdict on the message: it goes back
            // to the input without a reason.
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.succeed(returned())
                : Effect.map(reportRequestDefect(cause), returned),
            ),
          );
        if (outcome.kind !== 'sent') return outcome;
        const { followUpId } = outcome.value;
        if (followUpId !== undefined) keepSentDraft(followUpId, message);
        // Only this chat's message can continue its root. The session
        // also resumes other tasks beside it, including programs.
        if (
          continuing &&
          (!wasHeld || outcome.value.status === 'queued') &&
          session.continueRoot(target)
        ) {
          focusRun(target);
          const setup = yield* Effect.result(
            runSession.records.readSetup({
              runId: target,
              historyId,
              createdAt,
            }),
          );
          // A new conversation can start while the configuration is read.
          if (rootRunId.get() === target && !session.launched) {
            if (Result.isSuccess(setup) && setup.success?.config)
              adoptRunConfig(setup.success.config, setup.success.identity);
            else
              appendLocalErrorTranscript(
                `Resumed run ${target}: its configuration could not be adopted: ${Result.isFailure(setup) ? toErrorMessage(setup.failure) : 'it has no stored configuration'}`,
              );
          }
        }
        return SENT;
      }),
    );
  });

  /** A message back in the input, below whatever was typed since. */
  const returnToInput = (
    message: InputDraft,
    reason?: string,
  ): Effect.Effect<void> =>
    SubscriptionRef.update(draft, (current) =>
      restoreDraft(current, message),
    ).pipe(
      Effect.andThen(
        Effect.sync(() => {
          if (reason !== undefined) {
            setTransientNotice(
              `${reason} The message has been restored to the input.`,
              { ttlMs: Infinity },
            );
          }
        }),
      ),
    );

  const submit = Effect.fn('chatSubmit')(function* (
    { draft: submitted, line, media }: SubmittedDraft,
    holdUntil?: 'turn',
  ) {
    // The message takes the skills activated for it.
    const skills = yield* SubscriptionRef.modify(draft, (current) => [
      current.skills,
      { ...current, skills: [] },
    ]);
    const message: InputDraft = { ...submitted, skills };
    const send = (
      recipient: RunView | undefined,
      historyId: string | undefined,
      continuing: boolean,
    ) =>
      FiberSet.run(
        sending,
        sendMessage(
          recipient,
          historyId,
          continuing,
          message,
          line,
          media,
          holdUntil,
        ),
      );
    const route = Effect.gen(function* () {
      if (session.exited) return returned();
      // The run on screen takes the message.
      let snapshot = sessionView().get();
      const visited = visitedRun.get();
      if (visited) return yield* send(visited, snapshot.historyId, false);
      // A launch on its way: the message goes to its run once the session
      // holds it. One that ended without a run leaves the message to start
      // its own below.
      const pending = session.launched;
      if (pending !== undefined) {
        const launchedRun = yield* Deferred.await(pending);
        snapshot = runSession.view.current();
        if (launchedRun !== null)
          return yield* send(
            runViewOf(snapshot.listing, launchedRun),
            snapshot.historyId,
            true,
          );
      }
      // The root run the session holds, stopping or not, or one the user
      // stopped or a CLI thread between turns, continues. A new
      // conversation starts a fresh run, which picks its model again. A
      // run that does not start gives back only the skills: its failure is
      // in the transcript.
      const root = runViewOf(snapshot.listing, rootRunId.get());
      if (
        root !== undefined &&
        (isHeld(root) ||
          ((outcomeOf(root) === RUN_OUTCOME.CANCELLED ||
            runCodingAgent(root.identity)) &&
            acceptsFollowUp(root)))
      )
        return yield* send(root, snapshot.historyId, true);
      const started = yield* startSession(
        line,
        media.map((file) => file.path),
        skills,
      );
      if (!started) yield* returnToInput({ ...EMPTY_DRAFT, skills });
      return SENT;
    });
    // Where the message ended is decided once, here: a failure or a throw is
    // reported to the transcript and, like the runtime closing, sends the
    // message back to the input. Waiting for a forked send is
    // uninterruptible, so a message the session took is never also back in
    // the input.
    yield* Effect.gen(function* () {
      // Waiting for a model happens before the lane, so the exit's drain
      // (which takes the lane) never waits on a message that is not sent.
      if (!sessionMetaSignal.get().externalAgent)
        yield* modelConnection.connected;
      const routed = yield* inOrder(route);
      return Fiber.isFiber(routed)
        ? yield* Effect.uninterruptible(Fiber.join(routed))
        : routed;
    }).pipe(
      Effect.onExit((exit) =>
        Exit.isFailure(exit)
          ? returnToInput(message)
          : exit.value.kind === 'returned'
            ? returnToInput(message, exit.value.reason)
            : Effect.void,
      ),
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.sync(() =>
              appendLocalErrorTranscript(toErrorMessage(cause)),
            ),
      ),
    );
  });

  const activateSkill = (name: string): void => {
    const wasPending = SubscriptionRef.getUnsafe(draft).skills.includes(name);
    chat.sync(
      SubscriptionRef.update(draft, (current) => withSkill(current, name)),
    );
    appendLocalNotice(
      [
        `Skill ${wasPending ? 'refreshed' : 'activated'}: ${name}.`,
        'It will be applied to your next message.',
      ].join(' '),
    );
  };

  return {
    resume,
    resumeTask: runActions.resume,
    stop,
    takeBack,
    submit,
    submitted: Effect.andThen(
      inOrder(Effect.void),
      FiberSet.awaitEmpty(sending),
    ),
    activateSkill,
    clearPendingSkills: () =>
      chat.sync(
        SubscriptionRef.update(draft, (current) => ({
          ...current,
          skills: [],
        })),
      ),
  };
}
