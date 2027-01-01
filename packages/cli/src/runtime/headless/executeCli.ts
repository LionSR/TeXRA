import {
  Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Result,
  Scope,
} from 'effect';

import {
  RUN_OUTCOME,
  type AgentConfigPayload,
  generateRunId,
  ensureError,
  inRunTree,
  runViewOf,
} from '@texra-ai/worldline/schemas';
import { LaunchRefused, RunFailure } from '@texra-ai/worldline';
import {
  followPendingRequests,
  presentAgentFailure,
  presentRunFailure,
  presenterOn,
  type ProcessServices,
} from '@texra-ai/worldline/host';
import {
  SESSION_CLOSE_DEADLINE_MS,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
import type { CliRunResult } from '@cli/schemas/cliOutput';
import { decodeLaunchConfig } from '@texra/controllers/session/launchConfig';

import { attachCliSessionProgressProjection } from './sessionProgressSubscription';
import { createCliRuntimeHost } from './cliPresentationHost';
import { CliExitCode } from '../platform/exitCodes';
import {
  formatResumeCommand,
  formatResumeHint,
  taskCommand,
} from '../resumeCommand';
import { writeTextStderr, writeTextStderrAndWait } from '../platform/logSinks';
import { readCliPluginPins, runOutcomeExitCode } from './terminalStatus';
import {
  isQuiet,
  type CliContext,
  type CliInvocation,
} from '../platform/cliContext';
import type { CliPlatformServices } from '../platform/initPlatform';

/** What the model and the operator read when the run asks a person. */
const NOBODY_ANSWERS = 'This run has nobody it can ask.';

export interface CliExecuteOptions {
  /** The `CliPlatform` services the run uses, from the command that
   *  holds them: `session`, where the run starts and whose records and rows
   *  its output reads; `service`, whether the run outlives this process; and
   *  `shutdownScope`, of which the run's shutdown-status step is a child
   *  scope's finalizer, so it runs before the sessions close. */
  readonly services: Pick<
    CliPlatformServices,
    'session' | 'service' | 'shutdownScope'
  >;
  /** False when invocation-owned temporary inputs will not survive exit:
   *  a shutdown that leaves the run resumable then prints no resume
   *  command, as nothing could resume it. */
  readonly recoveryInputIsDurable: boolean;
  /** The agent CLI that answers the task in place of TeXRA's own agent
   *  (`--agent`). */
  readonly externalAgent?: string;
}

interface CliConfigExecuteResult {
  /** The run's result, absent when the run reached no end (a rejected
   *  config, an interrupted wait, a failed launch). */
  readonly result?: CliRunResult;
  /** The exit code the run's outcome maps to. */
  readonly exitCode: CliExitCode;
}

/**
 * Validate a headless CLI run's configuration and run it: stand up a runtime
 * host, run the request, always close the host, and resolve the terminal
 * outcome. Command handlers own command-specific config construction; this
 * owns the common request lifecycle, so program and chat runs
 * cannot drift on validation, run ids, host lifecycle or outcome handling.
 *
 * A run that opened never fails its launch: its end is its `run.end` row's,
 * and the exit code follows that outcome. A launch the session refused (a
 * `LaunchError`: its input, its tools) is presented once and exits
 * non-zero, as every host presents one, so the crash handler in
 * `bin/texra.ts` does not report it as a bug. Any other failure (the
 * session's `RunFailure`: a write that failed, a defect) is unexpected and
 * reaches that handler.
 */
export const executeCliConfig: (
  config: AgentConfigPayload,
  runContext: CliContext,
  options: CliExecuteOptions,
) => Effect.Effect<
  CliConfigExecuteResult,
  Error,
  ProcessServices | CliInvocation
> = Effect.fn('executeCliConfig')(
  function* (
    config: AgentConfigPayload,
    runContext: CliContext,
    options: CliExecuteOptions,
  ) {
    const parsed = yield* Effect.result(decodeLaunchConfig(config));
    if (Result.isFailure(parsed)) {
      writeTextStderr(parsed.failure.reason);
      return { exitCode: CliExitCode.Usage };
    }
    // The run id is decided before launch, so a shutdown that cuts the
    // launch can still name the run it leaves behind.
    const launchConfig = parsed.success;
    const runId = generateRunId();
    const session = yield* options.services.session;
    const plugins = yield* readCliPluginPins;
    // Everything the run attaches to the session for its output: closed once,
    // after the last result read, so the last line is on the wire before the
    // result record. The caller's scope also closes it on partial startup.
    const presentationScope = yield* Scope.fork(yield* Effect.scope);
    const presentationHost = yield* Effect.acquireRelease(
      Effect.sync(() => createCliRuntimeHost(runContext)),
      (host) => host.close(),
    ).pipe(Scope.provide(presentationScope));
    yield* presentationHost
      .attachRunProgressRenderer(session, runId)
      .pipe(Scope.provide(presentationScope));
    const notices = presenterOn({
      emit: (event, payload) => {
        presentationHost.emit(event, payload);
      },
    });
    // A question of the run or its children is denied as it opens. The
    // operator reads the reason as a warning on stderr, in either output
    // format, and the model in the tool result.
    yield* followPendingRequests(
      session.view,
      ({ runId: asker, requestId }) => {
        const { listing } = session.view.current();
        if (!inRunTree(listing, runViewOf(listing, asker), runId))
          return undefined;
        return session
          .request({
            kind: 'request.decide',
            runId: asker,
            requestId,
            decision: { action: 'deny', reason: NOBODY_ANSWERS },
          })
          .pipe(
            Effect.andThen(
              Effect.logWarning(
                `Denied a question of run ${asker}. ${NOBODY_ANSWERS}`,
              ),
            ),
            // Another client answered first, or its asker stopped.
            Effect.catch((error) =>
              Effect.logInfo(
                `Question ${requestId} was not denied: ${error.message}`,
              ),
            ),
            withLogChannel('questions'),
          );
      },
    ).pipe(Effect.forkIn(presentationScope));
    if (runContext.outputFormat === 'ndjson') {
      yield* attachCliSessionProgressProjection(session, runId).pipe(
        Scope.provide(presentationScope),
      );
    }
    // A shutdown step that fails changes what the exit waits for, so it is
    // said on stderr unless the user passed `--quiet`.
    const sayShutdownFailure = (
      what: string,
      cause: string,
    ): Effect.Effect<void> =>
      isQuiet(runContext)
        ? Effect.void
        : writeTextStderrAndWait(`[warn] [cli.shutdown] ${what}: ${cause}`);
    const finalized = yield* Deferred.make<void>();
    /** The run's launch and its committed end, which the session delivers.
     *  A shutdown abandons the wait: the process is going, and the run is
     *  left as its rows stand. */
    const launched = yield* Effect.forkChild(
      session
        .start({
          config: launchConfig,
          runId,
          externalAgent: options.externalAgent,
        })
        .pipe(
          Effect.flatMap((run) =>
            // The run's whole result, built once: what the command emits.
            Effect.map(run.result, (end) => ({
              ...end,
              runId: run.runId,
              plugins,
              workingDirectory: runContext.cwd,
            })),
          ),
        ),
    );
    const shutdownStatus = Effect.gen(function* () {
      // The run's finalization is done: nothing is left to wait for.
      if (yield* Deferred.isDone(finalized)) return;
      // Only the wait for the run's end is given up here; the finalization
      // leaves the run as its session needs, within the deadline below.
      yield* Fiber.interrupt(launched);
      yield* Deferred.await(finalized);
    });
    // Registered only once `shutdownStatus` exists: a shutdown scope already
    // closing runs this finalizer at once. A child of the process's shutdown
    // scope, so a shutdown runs this step before it closes the sessions;
    // closed with the step disarmed once the run's finalization is done, so
    // a completed run leaves nothing behind.
    const shutdownStatusScope = yield* Scope.fork(
      options.services.shutdownScope,
    );
    yield* Scope.addFinalizer(
      shutdownStatusScope,
      shutdownStatus.pipe(
        // The step's one deadline: the same budget a session close spends,
        // so a run that never unwinds cannot hold SIGTERM open. Running out
        // of it skips the resume command, so the expiry is said instead.
        Effect.timeoutOrElse({
          duration: SESSION_CLOSE_DEADLINE_MS,
          orElse: () =>
            sayShutdownFailure(
              `Task did not finish stopping within ${Duration.format(Duration.millis(SESSION_CLOSE_DEADLINE_MS))}`,
              `saved progress for ${runId} is intact; check \`${taskCommand(runContext, `history show ${runId}`)}\` to see if it can be resumed`,
            ),
        }),
        Effect.catchCause((cause) =>
          sayShutdownFailure(
            'Task shutdown failed; exiting without waiting for cleanup',
            Cause.pretty(cause),
          ),
        ),
      ),
    );

    let runResult: CliRunResult | undefined;
    let primaryRunFailure: { readonly error: unknown } | undefined;
    const exit = yield* Fiber.await(launched);
    // Only a shutdown interrupts the wait, through the step above or as it
    // closes the session (exit 130): the run has no end.
    const interrupted =
      Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause);
    if (Exit.isSuccess(exit)) {
      runResult = exit.value;
    } else if (!interrupted) {
      const failure = Cause.squash(exit.cause);
      // The session words a launch's failure as a `RunFailure` (what it
      // failed with is its cause, when it has one), or a refused one as
      // `LaunchRefused`.
      const err =
        failure instanceof RunFailure ? (failure.cause ?? failure) : failure;
      // Only a refused launch resolves to a non-zero
      // exit code here; anything else is unexpected and keeps propagating
      // to the crash handler.
      // A launch refused
      // before its run opened is the caller's to present (the session
      // presents none), as every host presents one (`presentRunFailure`).
      // A run that opened never fails its launch: its end is its `run.end`
      // row's.
      if (err instanceof LaunchRefused) yield* presentRunFailure(notices, err);
      else primaryRunFailure = { error: err };
    }

    const finalization = yield* Effect.result(
      Effect.gen(function* () {
        // The service would go on running it, so it is stopped there. A
        // stopped one-shot run takes no resume, so none is offered.
        if (interrupted && Result.isSuccess(options.services.service))
          yield* session
            .request({ kind: 'run.stop', runId, reason: 'user' })
            .pipe(
              Effect.catch((error) =>
                sayShutdownFailure(
                  'The TeXRA service may still be running the task',
                  error.message,
                ),
              ),
            );
        // The session's close, which follows, interrupts a run of this
        // process with nothing written: its committed rows say whether it
        // can be resumed, and the resume command is said on stderr, the
        // human-facing stream.
        else if (
          interrupted &&
          options.recoveryInputIsDurable &&
          (yield* session.records.readSetup(runId))?.continues
        )
          yield* writeTextStderrAndWait(
            formatResumeHint(undefined, formatResumeCommand(runContext, runId)),
          );
        if (runResult?.error)
          yield* presentAgentFailure(notices, runResult.error);
      }),
    );
    yield* Scope.close(presentationScope, Exit.void);
    // Done only now: a signal during the finalization, or the last progress
    // records, waits for it, and the step the close below runs finds nothing
    // left to do.
    yield* Deferred.succeed(finalized, undefined);
    yield* Scope.close(shutdownStatusScope, Exit.void);
    if (Result.isFailure(finalization)) {
      return yield* Effect.die(
        primaryRunFailure
          ? new AggregateError(
              [primaryRunFailure.error, finalization.failure],
              'CLI run failed and its finalization failed',
            )
          : finalization.failure,
      );
    }
    if (primaryRunFailure) return yield* Effect.die(primaryRunFailure.error);
    if (runResult === undefined) {
      return {
        exitCode: interrupted
          ? CliExitCode.Interrupted
          : runOutcomeExitCode(RUN_OUTCOME.FAILED),
      };
    }

    return {
      result: runResult,
      exitCode: runOutcomeExitCode(runResult.outcome),
    };
  },
  Effect.scoped,
  Effect.catchCause((cause) => Effect.fail(ensureError(cause))),
);
