import { Effect, Result, Stream } from 'effect';

import {
  runViewOf,
  formatResultCount,
  type RunView,
  topRuns,
  isHeld,
  isModelOptionAvailable,
} from '@texra-ai/worldline/schemas';
import { type Session } from '@texra-ai/worldline';
import { loadModelOptions } from '@texra/model/modelOptions';
import {
  codingAgent,
  runCodingAgent,
} from '@texra/tools/agentCli/externalAgents';
import { formatCliSessionStatus } from '@cli/chat/tui/sessionStatus';
import {
  selectedRunId as selectedRunIdSignal,
  openInfoPane,
  rootRunId,
  sessionMeta,
  setTransientNotice,
} from '@cli/chat/tui/state/cliState';
import { listing } from '@cli/chat/tui/state/sessionView';
import { terminalCapabilities } from '@cli/chat/tui/state/terminalCapabilities';
import {
  appendLocalErrorTranscript,
  appendLocalNotice,
  appendLocalRequestRejection,
} from '@cli/chat/tui/state/transcript';
import { forkRun } from '@texra/controllers/session/runActionPolicy';
import { modelAvailabilityLabel } from '@ui/copy/modelAccess';
import { requestErrorText } from '@ui/copy/requestErrors';
import { TASK_ACTIONS } from '@ui/copy/nestedRuns';

import { formatSlashCommandHelp } from '../helpText';
import type { SlashCommand, SlashCommands } from '../slashRegistry';
import {
  type SlashCommandContext,
  type SlashCommandEffect,
} from './slashContext';

export function showCliSlashCommandHelp(commands: SlashCommands): void {
  openInfoPane(
    '/help',
    formatSlashCommandHelp(
      commands.list,
      terminalCapabilities.get().kittyKeyboard,
    ),
  );
}

export const showCliSessionStatus = Effect.fn('showCliSessionStatus')(
  function* (context: SlashCommandContext) {
    const meta = sessionMeta.get();
    const view = listing.get();
    const activeRunId = selectedRunIdSignal.get();
    const run = runViewOf(view, activeRunId);
    const model = run?.model ?? meta.model;
    // The skills the run's latest step lists, read from its rows.
    const activeSkills =
      activeRunId === undefined
        ? []
        : yield* context.runSession.records.readSkills(activeRunId);
    const name = run ? runCodingAgent(run.identity) : meta.externalAgent;
    const agent = name && codingAgent(name);
    const [option] = agent
      ? []
      : yield* loadModelOptions(context.cliContext.config, [model]);
    appendLocalNotice(
      formatCliSessionStatus(view, run, {
        agent: meta.chat.label,
        model,
        modelReasoning: option?.reasoning,
        modelAccess: agent
          ? { label: agent.label }
          : option && !isModelOptionAvailable(option)
            ? { label: modelAvailabilityLabel(option) }
            : option?.usageRoute,
        activeSkills,
        sessionId: run ? rootRunId.get() : undefined,
        invocation: context.cliContext,
        approvalPolicy: context.getApprovalPolicy(),
      }),
    );
  },
);

/** `/compact`: one runtime request on the chat's session; the outcome or
 *  rejection becomes a notice. */
function requestCliSessionCompaction(runSession: Session): Effect.Effect<void> {
  return Effect.suspend(() => {
    const runId = selectedRunIdSignal.get();
    if (runId === undefined) {
      setTransientNotice('No agent to compact.');
      return Effect.void;
    }
    return runSession.request({ kind: 'run.compact', runId }).pipe(
      Effect.match({
        onFailure: (error) => appendLocalRequestRejection(error, runId),
        onSuccess: () => {
          appendLocalNotice(
            'Context compaction requested. The agent will process it on the next model call.',
            runId,
          );
        },
      }),
    );
  });
}

/** `/retry`: send the focused agent's failed turn again. The agent working
 *  is the answer, so only a rejection says anything. */
const retryCliTurn = (runSession: Session): Effect.Effect<void> =>
  Effect.suspend(() => {
    const runId = selectedRunIdSignal.get();
    const run = runId && runViewOf(listing.get(), runId);
    if (!run?.actions.includes('retry')) {
      setTransientNotice('No failed message to try again.');
      return Effect.void;
    }
    return runSession.request({ kind: 'run.retry', runId: run.id }).pipe(
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.sync(() => appendLocalRequestRejection(error, run.id)),
      ),
    );
  });

/** The root tasks this window can resume that no process holds and that
 *  did not end, newest first. */
function interruptedTasks(): RunView[] {
  return topRuns(listing.get()).filter((run) => run.actions.includes('resume'));
}

/**
 * `/resume all`: every interrupted task resumes beside this chat
 * (`resumeTask`) and joins the agent list (Tab); one a resume refuses says
 * why on its own line, and the rest still resume.
 */
export function resumeInterruptedTasks(
  resumeTask: SlashCommandContext['resumeTask'],
): SlashCommandEffect {
  return Effect.suspend(() => {
    const tasks = interruptedTasks();
    if (tasks.length === 0) {
      setTransientNotice('No interrupted tasks to resume.');
      return Effect.void;
    }
    appendLocalNotice(
      `Resuming ${formatResultCount(tasks.length, 'task')}: ${tasks
        .map((task) => task.title)
        .join(', ')}. Tab lists them.`,
    );
    return Effect.forEach(
      tasks,
      (task) =>
        resumeTask(task.id).pipe(
          Effect.catch((rejection) =>
            Effect.sync(() => {
              if (rejection._tag === 'Cancelled') return;
              appendLocalErrorTranscript(
                `Could not resume ${task.title}: ${requestErrorText(rejection)}`,
                task.id,
              );
            }),
          ),
        ),
      { concurrency: 'unbounded', discard: true },
    ).pipe(Effect.forkDetach, Effect.asVoid);
  });
}

/** `/rename <title>`: the focused task's own title, which a later model
 *  title does not replace. */
function renameCliTask(
  runSession: Session,
  title: string,
): Effect.Effect<void> {
  return Effect.suspend(() => {
    const runId = selectedRunIdSignal.get();
    if (runId === undefined) {
      setTransientNotice('No task to rename.');
      return Effect.void;
    }
    const trimmed = title.trim();
    if (trimmed === '') {
      setTransientNotice('Usage: /rename <title>');
      return Effect.void;
    }
    return runSession
      .request({ kind: 'run.rename', runId, title: trimmed })
      .pipe(
        Effect.match({
          onFailure: (error) => appendLocalRequestRejection(error, runId),
          onSuccess: () => setTransientNotice(`Renamed to ${trimmed}.`),
        }),
      );
  });
}

/**
 * `/fork`: a new task holding the focused conversation up to its latest
 * completed point, which this chat then continues; the original keeps its
 * history and stays in `/resume`. Its transcript starts empty, so a line
 * says where it came from.
 */
const forkCliTask: (context: SlashCommandContext) => SlashCommandEffect =
  Effect.fn('forkCliTask')(function* (context: SlashCommandContext) {
    const runId = selectedRunIdSignal.get() ?? rootRunId.get();
    if (runId === undefined) {
      setTransientNotice('No conversation to fork yet.');
      return;
    }
    const source = runViewOf(listing.get(), runId);
    // Cut before this chat lets go of the source, so the fork reads it as
    // it stands now.
    const forked = yield* Effect.result(forkRun(context.runSession, runId));
    if (Result.isFailure(forked)) {
      appendLocalRequestRejection(forked.failure, runId);
      return;
    }
    const fork = forked.success.runId;
    // The chat holds one task: the conversation it shows gives way to the
    // fork, as `/clear` gives way to a new task (refused mid-response). The
    // fork is taken up once the source has ended, so the source's end cannot
    // land on the chat's new task.
    if (!context.resetSession()) {
      appendLocalNotice(
        'The fork is ready in /resume; it opens there once this response is done.',
        runId,
      );
      return;
    }
    const ended = yield* context.runSession.view.listingsFor([runId]).pipe(
      Stream.takeUntil((view) => {
        const run = runViewOf(view, runId);
        return run === undefined || !isHeld(run);
      }),
      Stream.runDrain,
      Effect.timeout('10 seconds'),
      Effect.result,
    );
    if (Result.isFailure(ended)) {
      appendLocalNotice(
        'The fork is ready in /resume; the task it came from has not finished stopping.',
      );
      return;
    }
    yield* context.resumeRun(fork);
    // The resume said why it did not open; the chat then holds no task.
    if (rootRunId.get() !== fork) {
      appendLocalNotice('The fork is ready in /resume.');
      return;
    }
    const title = source ? source.title : runId;
    appendLocalNotice(
      `${TASK_ACTIONS.forkedFrom(title)}. The assistant remembers that conversation; the original stays in /resume.`,
      fork,
    );
  });

/** The task commands: compacting the focused agent's context, and leaving.
 *  The agent list (Tab) lists and focuses the task's agents; typing to a
 *  focused agent messages it. */
export function sessionContributions(): SlashCommand[] {
  return [
    {
      name: 'compact',
      description: 'Request context compaction',
      category: 'session',
      echo: true,
      handler: (_remainder, context) =>
        requestCliSessionCompaction(context.runSession),
    },
    {
      name: 'retry',
      description: 'Try again after a model request failed',
      category: 'session',
      echo: true,
      handler: (_remainder, context) => retryCliTurn(context.runSession),
    },
    {
      name: 'fork',
      description: 'Fork this conversation into a new task',
      category: 'session',
      echo: true,
      handler: (_remainder, context) => context.inOrder(forkCliTask(context)),
    },
    {
      name: 'rename',
      description: 'Rename the current task',
      category: 'session',
      echo: true,
      handler: (remainder, context) =>
        renameCliTask(context.runSession, remainder),
    },
    {
      name: 'exit',
      description: 'Exit texra',
      aliases: ['quit'],
      category: 'session',
      handler: (_remainder, context) =>
        Effect.sync(() => {
          // Deliberately does NOT interrupt: the graceful teardown owns
          // that policy and skips the interrupt for a resumable-idle root,
          // so `/exit` agrees with Ctrl-C by construction instead of
          // pre-empting it.
          context.requestInputExit();
        }),
    },
  ];
}
