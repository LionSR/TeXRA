import { Effect, Result, Stream } from 'effect';

import {
  runViewOf,
  formatResultCount,
  topRuns,
  isHeld,
  isModelOptionAvailable,
} from '@texra-ai/worldline/schemas';
import type { Session } from '@texra-ai/worldline';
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
  requestOrSay,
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
      }),
    );
  },
);

/** `/compact`: the focused agent's context. */
const compactAgent = Effect.fn('compactAgent')(function* (runSession: Session) {
  const runId = selectedRunIdSignal.get();
  if (runId === undefined) return setTransientNotice('No agent to compact.');
  if (yield* requestOrSay(runSession, { kind: 'run.compact', runId }, runId))
    appendLocalNotice(
      'Context compaction requested. The agent will process it on the next model call.',
      runId,
    );
});

/** `/retry`: send the focused agent's failed turn again. The agent working
 *  is the answer, so only a rejection says anything. */
const retryTurn = Effect.fn('retryTurn')(function* (runSession: Session) {
  const run = runViewOf(listing.get(), selectedRunIdSignal.get());
  if (!run?.actions.includes('retry'))
    return setTransientNotice('No failed message to try again.');
  yield* requestOrSay(runSession, { kind: 'run.retry', runId: run.id }, run.id);
});

/**
 * `/resume all`: every interrupted task resumes beside this chat
 * and joins the agent list (Tab); one a resume refuses says why on its own
 * line, and the rest still resume.
 */
export function resumeInterruptedTasks(
  resumeTask: SlashCommandContext['resumeTask'],
): SlashCommandEffect {
  return Effect.suspend(() => {
    const tasks = topRuns(listing.get()).filter((run) =>
      run.actions.includes('resume'),
    );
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
const renameTask = Effect.fn('renameTask')(function* (
  runSession: Session,
  title: string,
) {
  const runId = selectedRunIdSignal.get();
  if (runId === undefined) return setTransientNotice('No task to rename.');
  if (title === '') return setTransientNotice('Usage: /rename <title>');
  if (
    yield* requestOrSay(runSession, { kind: 'run.rename', runId, title }, runId)
  )
    setTransientNotice(`Renamed to ${title}.`);
});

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

/** The commands on the focused task, and leaving. Typing to a focused agent
 *  messages it. */
export const sessionCommands = (): readonly SlashCommand[] => [
  {
    name: 'compact',
    description: 'Request context compaction',
    category: 'session',
    echo: true,
    handler: (_remainder, context) => compactAgent(context.runSession),
  },
  {
    name: 'retry',
    description: 'Try again after a model request failed',
    category: 'session',
    echo: true,
    handler: (_remainder, context) => retryTurn(context.runSession),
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
    handler: (remainder, context) => renameTask(context.runSession, remainder),
  },
  {
    name: 'exit',
    description: 'Exit texra',
    aliases: ['quit'],
    category: 'session',
    // The exit decides whether to interrupt a run, as it does for Ctrl-C.
    handler: (_remainder, context) => Effect.sync(context.requestInputExit),
  },
];
