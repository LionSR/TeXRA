import { Effect, Result } from 'effect';

import { toErrorMessage, type RunId } from '@texra-ai/worldline/schemas';
import { forkRun } from '@texra/controllers/session/runActionPolicy';
import { approvalPolicyLabel } from '@ui/copy/approvalPolicy';
import { requestErrorText } from '@ui/copy/requestErrors';

import {
  formatResumeCommand,
  oneShotResumeNotice,
} from '../runtime/resumeCommand';
import { readResumeSetup, resolveTaskId } from '../runtime/history';
import { CliExitCode } from '../runtime/platform/exitCodes';
import { cliPlatform } from '../runtime/platform/initPlatform';
import { writeTextStderr } from '../runtime/platform/logSinks';
import { interactiveTerminalRejection } from '../runtime/terminal/terminalRequirements';
import {
  CliUsageError,
  failUsage,
  type CliContext,
} from '../runtime/platform/cliContext';

function loadFailureMessage(id: RunId, error: unknown): string {
  return `Could not load session ${id}: ${toErrorMessage(error)}`;
}

/** Report a failed resume step: a usage error names itself, any other
 *  failure reads as a session that could not load. */
function resumeFailureExit(id: RunId, error: unknown): number {
  if (error instanceof CliUsageError) {
    writeTextStderr(error.message);
    return CliExitCode.Usage;
  }
  writeTextStderr(loadFailureMessage(id, error));
  return CliExitCode.AgentError;
}

/**
 * Continue a stored conversation in the interactive chat (so a usable
 * terminal is required), whose `/resume` calls the session's resume. This
 * names the session with its persisted record rather than mounting the TUI
 * itself: `cliCommand`'s launch mounts it once this program has finished.
 * This entry never suppresses the platform's
 * own signal handlers: the window below (the ownership gate, the resume)
 * still needs a graceful handler, and `runChat` hands ownership over once Ink
 * mounts.
 */
export const runResumeCommand = Effect.fn('runResumeCommand')(function* (
  context: CliContext,
  given: string,
  fork = false,
) {
  // A conversation continues in the service, which every chat is a client
  // of: the platform starts it when none runs.
  const stores = yield* cliPlatform;
  const runSession = yield* stores.runSession;
  const id = yield* resolveTaskId(runSession, given);
  const setupResult = yield* Effect.result(
    readResumeSetup(runSession, id, context),
  );
  if (Result.isFailure(setupResult))
    return resumeFailureExit(id, setupResult.failure);
  // A fork reads the source's committed rows, whoever holds it, and the
  // chat continues the new task.
  if (fork) {
    const terminalRejection = interactiveTerminalRejection(context, 'resume', {
      headlessMessage: `Forking continues the new task in an interactive chat: run \`${formatResumeCommand(
        context,
        id,
        { approvalPolicy: context.approvalPolicy, fork: true },
      )}\` in a terminal.`,
    });
    if (terminalRejection) return yield* failUsage(terminalRejection);
    const forked = yield* Effect.result(forkRun(runSession, id));
    if (Result.isFailure(forked)) {
      return yield* failUsage(requestErrorText(forked.failure));
    }
    const forkId = forked.success.runId;
    const forkSetup = yield* Effect.result(
      readResumeSetup(runSession, forkId, context),
    );
    if (Result.isFailure(forkSetup))
      return resumeFailureExit(forkId, forkSetup.failure);
    return {
      chat: { initialResume: forkSetup.success },
    };
  }
  const oneShot = oneShotResumeNotice(
    context,
    id,
    setupResult.success,
    context.approvalPolicy,
  );
  if (oneShot !== undefined) return yield* failUsage(oneShot);
  // A resumed task continues under the approval it was launched with: a
  // requested policy is said not to apply, never dropped silently. A
  // chat's new rounds take it.
  if (context.requestedApprovalPolicy !== undefined)
    writeTextStderr(
      `Note: task ${id} resumes with its original approval policy (not ${approvalPolicyLabel(context.requestedApprovalPolicy)}); new messages use the requested policy.`,
    );

  // Headless callers are rejected before the chat loads anything.
  const runCommand = `${context.commandName} run`;
  const terminalRejection = interactiveTerminalRejection(context, 'resume', {
    headlessMessage: `Resuming opens an interactive chat; run \`${formatResumeCommand(
      context,
      id,
      { approvalPolicy: context.approvalPolicy },
    )}\` in a terminal. For scripting, use \`${runCommand}\`.`,
    nonInteractiveFallback: `\`${runCommand}\``,
  });
  if (terminalRejection) return yield* failUsage(terminalRejection);
  return { chat: { initialResume: setupResult.success } };
});
