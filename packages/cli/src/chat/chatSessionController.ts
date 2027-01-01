// Starts, resumes and stops the chat's run, and sends what the composer
// submits. It renders nothing: the Ink layer calls the commands it returns.

import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FiberSet,
  Option,
  Scope,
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
  RUN_OUTCOME,
  type RunId,
  acceptsFollowUp,
  toErrorMessage,
  isHeld,
  outcomeOf,
} from '@texra-ai/worldline/schemas';
import { CliExitCode } from '@cli/runtime/platform/exitCodes';
import { CliUsageError } from '@cli/runtime/platform/cliContext';
import { readResumeSetup } from '@cli/runtime/history';
import { resumeRun } from '@texra/controllers/session/runActionPolicy';
import { createHostRunActions } from '@texra/controllers/session/hostRunActions';
import { runCodingAgent } from '@texra/tools/agentCli/externalAgents';
import { decodeLaunchConfig } from '@texra/controllers/session/launchConfig';
import { isRequestRejection } from '@texra/controllers/session/hostCallFailure';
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
  launchInFlight,
  waitingMessages,
} from './tui/state/sessionRunState';
import {
  oneShotResumeNotice,
  type ResumeInvocation,
} from '../runtime/resumeCommand';
import { listing, sessionView } from './tui/state/sessionView';
import { subscribeToSignalChanges } from '@texra/shared/signals';
import { presentInTranscript } from './tui/state/questionNotices';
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
import {
  EMPTY_DRAFT,
  type SubmittedDraft,
  restoreDraft,
  withSkill,
  type InputDraft,
} from './tui/input/draftAttachments';
import type { ModelConnection } from './tui/modelConnection';
import type { ConfigProvider } from '@texra-ai/worldline/plugins';

/** `recover` from a failure or a defect; an interruption, a fiber the runtime
 *  is tearing down, passes through. */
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

export type ChatSessionController = ReturnType<
  typeof createChatSessionController
>;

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
  /** The settings a run's model is chosen under. */
  readonly config: ConfigProvider;
  /** The process runtime, for a stop alone: Ctrl-C asks for one, and a
   *  second Ctrl-C leaves the process at once, closing the shutdown scope
   *  before a fiber it held could land the request. */
  readonly runtime: ProcessRuntime;
  /** The composer's draft: the skills a message takes, and where a message
   *  the session does not take goes back to. */
  readonly draft: SubscriptionRef.SubscriptionRef<InputDraft>;
  /** Chat messages wait here until a model is connected. */
  readonly modelConnection: ModelConnection;
}

/** A message the session did not take, naming why when there is a reason;
 *  undefined stands for one it took. */
interface Returned {
  readonly reason: string | undefined;
}

export function createChatSessionController(init: ChatSessionControllerInit) {
  const {
    session,
    runSession,
    chat,
    untilShutdown,
    cwd,
    config,
    runtime,
    draft,
    modelConnection,
  } = init;
  /** The text of a request's rejection, or undefined on success. */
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

  // Attached for the chat's lifetime, so a background child of an earlier turn
  // still reaches the chat after its root ends.
  chat.fork(
    init
      .attach({
        emit: (event, payload) => {
          presentInTranscript[event](payload);
        },
      })
      .pipe(Scope.provide(chat.scope)),
  );

  // The terminal's binding of the hosts' one run-action body. A run is
  // taken up by the path that launched it (the root launch adopts its run;
  // a task resumed beside the chat joins the agent list).
  const runActions = createHostRunActions({
    session: runSession,
    present: notices,
    launched: () => Effect.void,
  });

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
   * owned by the process's shutdown scope, until the launch ends; one `body`
   * leaves unended ends with `unended`. False while another launch is on its
   * way.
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

  /** A fresh root run of the chat's agent on the model it selects now, with
   *  the skills the user activated for its instruction. Completes with
   *  whether the session holds the run. */
  const startSession = (
    instruction: string,
    mediaFiles: readonly string[],
    skills: readonly string[],
  ): Effect.Effect<boolean, never, ProcessServices> =>
    Effect.suspend(() => {
      let held = false;
      const resolveConfig = Effect.gen(function* () {
        const meta = sessionMetaSignal.get();
        const selection = meta.externalAgent
          ? meta
          : yield* selectChatModel(config, {
              model: meta.model,
              reason: meta.modelSource,
            });
        return {
          ...meta.chat,
          model: selection.model,
          instruction,
          ...(skills.length > 0 && { skills: [...skills] }),
          workingDirectory: cwd,
          ...(mediaFiles.length > 0 && { mediaFiles: [...mediaFiles] }),
        } satisfies AgentConfigPayload;
      });
      return claimRootLaunch((launched) => {
        // A configuration that cannot be prepared has no launch to show its
        // failure: it shows here, below the instruction it was typed for,
        // which a configuration that never resolved has not shown yet.
        const prepared = resolveConfig.pipe(
          Effect.tapError(() =>
            Effect.sync(() => appendLocalUserTranscript(instruction)),
          ),
          Effect.flatMap(decodeLaunchConfig),
          Effect.tap((config) => Effect.sync(() => adoptRunConfig(config))),
          Effect.tapError(showFailure),
        );
        const launch = Effect.gen(function* () {
          const config = yield* prepared;
          // A launch that fails is shown by the run actions.
          const run = yield* runActions.runValidated(config, {
            runId: generateRunId(),
            externalAgent: sessionMetaSignal.get().externalAgent,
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

  // The user's resume of a conversation they pick. Config is adopted once
  // the session accepted the resumed run.
  const resume = (id: RunId): Effect.Effect<void, Error, ProcessServices> =>
    claimRootLaunch((launched) => {
      const refuse = (message: string): void => {
        appendLocalErrorTranscript(message);
        session.endLaunch(launched, { exitCode: CliExitCode.Usage });
      };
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
        if (setup instanceof CliUsageError) return refuse(setup.message);
        const oneShot = oneShotResumeNotice(init.invocation, id, setup);
        if (oneShot !== undefined) return refuse(oneShot);

        // The run keeps its model, so one that cannot run is said here with
        // what to do, as `texra resume` says it.
        if (!runCodingAgent(setup.identity))
          yield* selectChatModel(config, {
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
          return session.endLaunch(launched, { exitCode: CliExitCode.Usage });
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
          Effect.andThen(
            Effect.sync(() =>
              session.endLaunch(launched, { exitCode: CliExitCode.AgentError }),
            ),
          ),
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
  /** Bring the newest message this chat queued for the run on screen back into
   *  the input. False when none is waiting. */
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
  /** Stop the root run as the user: its background work is cancelled with it,
   *  and the messages this chat queued for it return to the input. */
  const stop = (): void => {
    const launched = launchInFlight();
    runtime.runFork(
      launched === undefined
        ? stopRoot(rootRunId.get() ?? null)
        : Effect.flatMap(Deferred.await(launched), stopRoot),
    );
  };

  // Where each message goes, and what a command makes of the chat (its task
  // or model), are decided one at a time, in the order typed.
  // A message that starts a task holds the order until the session holds that
  // task. The send itself runs outside: the session keeps a run's messages in
  // order.
  const inOrder = Semaphore.makeUnsafe(1).withPermit;
  // The sends in flight, which a graceful exit waits for.
  const sending = untilShutdown.sync(FiberSet.make<Returned | undefined>());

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
    if (!recipient || !historyId) return { reason: SELECTED_TASK_GONE };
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
            Effect.map((value) => ({ value })),
            Effect.catch((error) =>
              Effect.succeed<Returned>({ reason: requestErrorText(error) }),
            ),
            // A defect is logged and worded. Teardown mid-send is not a
            // verdict on the message: it goes back without a reason.
            Effect.catchCause((cause) =>
              Cause.hasInterruptsOnly(cause)
                ? Effect.succeed<Returned>({ reason: undefined })
                : Effect.map(
                    reportRequestDefect(cause),
                    (reason): Returned => ({ reason }),
                  ),
            ),
          );
        if (!('value' in outcome)) return outcome;
        const { followUpId } = outcome.value;
        if (followUpId !== undefined) keepSentDraft(followUpId, message);
        // Only this chat's message can continue its root. The session
        // also resumes other tasks beside it.
        if (
          continuing &&
          (!wasHeld || outcome.value.status === 'queued') &&
          session.continueRoot(target)
        )
          focusRun(target);
        return undefined;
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

  /** Send a message of the composer: the first instruction of a fresh root run,
   *  or a follow-up to the run on screen or the conversation's root, which the
   *  session continues if the user stopped it. */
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
      if (session.exited) return { reason: undefined };
      // The run on screen takes the message.
      const { historyId } = sessionView().get();
      const visited = visitedRun.get();
      if (visited) return yield* send(visited, historyId, false);
      // A new conversation starts a fresh run, which picks its model
      // again. A run that does not start gives back only the skills: its
      // failure is in the transcript.
      const root = session.continuedRoot();
      if (root) return yield* send(root, historyId, true);
      const started = yield* startSession(
        line,
        media.map((file) => file.path),
        skills,
      );
      if (!started) yield* returnToInput({ ...EMPTY_DRAFT, skills });
      return undefined;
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
          : exit.value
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
      `Skill ${wasPending ? 'refreshed' : 'activated'}: ${name}. It will be applied to your next message.`,
    );
  };

  return {
    resume,
    /** Resume a task beside the chat, which keeps its own conversation. A
     *  failed launch is shown here; a rejection is the caller's to word. */
    resumeTask: runActions.resume,
    stop,
    takeBack,
    submit,
    inOrder,
    /** Done once every message submitted so far has been sent, or has started
     *  its run. */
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
