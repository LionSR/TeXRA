// A command about a stored task, as a person pastes it into a shell. Every
// surface that names one reads it here: the chat's exit hint and status bar,
// the headless interruption hint, `texra resume` and each message that
// points at `history`.
import { Result } from 'effect';
import * as CommandLine from 'effect/process/CommandLine';

import {
  APPROVAL_POLICY_DEFAULT,
  formatCount,
  isEmptyUsage,
  programOf,
  type ApprovalPolicy,
  type RunId,
  type RunSetup,
  type TokenUsageStats,
} from '@texra-ai/worldline/schemas';
import { IS_WINDOWS } from '@texra-ai/worldline/node';
import { usageCostLabel } from '@ui/copy/modelAccess';
import { TASK_ACTIONS } from '@ui/copy/nestedRuns';
import { visibleTokenStats } from '@ui/copy/tokenUsage';

import { readCliCwd, type CliContext } from './platform/cliContext';

/** What of this invocation a command about a task repeats: the program's
 *  name and the project. */
export type TaskInvocation = Pick<CliContext, 'commandName' | 'cwd'>;

/** What of this invocation the resume command repeats: the program's name,
 *  the project (`--cwd`, when it is not the shell's directory) and the
 *  skill sources (`--source`). */
export type ResumeInvocation = Pick<
  CliContext,
  'commandName' | 'cwd' | 'skillSourcePaths'
>;

interface ResumeCommandOptions {
  /** The policy in force now: a chat may have changed the one it was
   *  launched with. None when the invocation asked for none. */
  readonly approvalPolicy: ApprovalPolicy | undefined;
  /** Continue as a new task holding the run's conversation. */
  readonly fork?: boolean;
}

/** The shell's directory, which the command is pasted back into; undefined
 *  once that directory is deleted, so the command names the project. */
function shellDirectory(): string | undefined {
  try {
    return readCliCwd();
  } catch {
    return undefined;
  }
}

/** The shell a person pastes the hint into: PowerShell on Windows. */
const SHELL_FORMAT = IS_WINDOWS ? 'powershell' : 'posix';

/** A path from argv or the working directory, which holds no NUL to fail on. */
const shellArgument = (value: string): string =>
  Result.getOrThrow(CommandLine.quote(value, { format: SHELL_FORMAT }));

/**
 * `words` (`history show <id>`) as a command of this invocation: under the
 * program's name, and naming the project when it is not the shell's
 * directory, since a task is found only in its own project.
 */
export function taskCommand(invocation: TaskInvocation, words: string): string {
  const { commandName, cwd } = invocation;
  const cwdArg = cwd !== shellDirectory() ? ` --cwd ${shellArgument(cwd)}` : '';
  return `${commandName} ${words}${cwdArg}`;
}

export function formatResumeCommand(
  invocation: ResumeInvocation,
  runId: string,
  options: ResumeCommandOptions,
): string {
  const policyFlag =
    options.approvalPolicy !== undefined &&
    options.approvalPolicy !== APPROVAL_POLICY_DEFAULT
      ? ` --approval-policy ${options.approvalPolicy}`
      : '';
  const forkFlag = options.fork === true ? ' --fork' : '';
  const sourceFlags = invocation.skillSourcePaths
    .map((source) => ` --source ${shellArgument(source)}`)
    .join('');
  return `${taskCommand(invocation, `resume ${runId}${forkFlag}`)}${policyFlag}${sourceFlags}`;
}

/** The task's usage, as the progress view's usage strip counts it. */
function resumeUsageLines(usage: TokenUsageStats): readonly string[] {
  const tokens = visibleTokenStats(usage)
    .map(({ label, value }) => `${formatCount(value)} ${label.toLowerCase()}`)
    .join(', ');
  return [`Token usage: ${tokens}`, `Task cost: ${usageCostLabel(usage)}`];
}

/** What a terminal prints as it leaves a task that can go on: the task's
 *  usage when it has any (the chat's exit counts the root run's and every
 *  descendant's), then the one command that resumes it. */
export function formatResumeHint(
  usage: TokenUsageStats | undefined,
  resumeCommand: string,
): string {
  return [
    ...(usage && !isEmptyUsage(usage) ? resumeUsageLines(usage) : []),
    TASK_ACTIONS.resumeHint,
    `  ${resumeCommand}`,
  ].join('\n');
}

/** Why `run` is not reopened as a chat. A program's run cannot continue.
 *  One launched to run once (a headless `texra run`) that has ended reads no
 *  messages, so a fork, a new task holding its conversation, is how it
 *  continues. One
 *  stopped mid-turn (no outcome yet) still resumes to finish it, and any
 *  other run resumes: both read undefined. */
export function oneShotResumeNotice(
  invocation: ResumeInvocation,
  runId: RunId,
  run: RunSetup,
  approvalPolicy: ApprovalPolicy | undefined,
): string | undefined {
  if (run.config && programOf(run.config) !== null)
    return `Task ${runId} ran a program, which cannot be continued. View it with \`${taskCommand(invocation, `history show ${runId}`)}\`, or run the program again.`;
  if (run.takesFollowUps || run.standing.kind !== 'ended') return undefined;
  return `Task ${runId} is a one-shot task and cannot accept follow-up messages. View it with \`${taskCommand(invocation, `history show ${runId}`)}\`, or fork it with \`${formatResumeCommand(invocation, runId, { approvalPolicy, fork: true })}\`.`;
}
