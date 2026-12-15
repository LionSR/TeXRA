import * as path from 'node:path';

import { Effect } from 'effect';

import {
  runViewOf,
  collapseWhitespace,
  formatBytes,
  isRunId,
  programOf,
  RUN_OUTCOME,
  type RunId,
  type RunOutcome,
  type RunFileEntry,
  serializeFilteredConfig,
  type AgentRunListingEntry,
} from '@texra-ai/worldline/schemas';
import type { RunEnd, Session } from '@texra-ai/worldline';
import { listRunGeneratedFiles } from '@texra-ai/worldline/host';
import { runStatusLabel } from '@ui/copy/runStatus';
import { readRelaunchSetup } from '@texra/controllers/session/runActionPolicy';
import {
  runStatusKey,
  type RunStatusKey,
} from '@texra/shared/session/runStatusKey';

import { CliUsageError } from './platform/cliContext';
import { taskCommand, type TaskInvocation } from './resumeCommand';
import { safeTerminalText } from './terminal/terminalText';
import { formatConversation } from './history/conversationFormat';
import type { RunView, AgentConfig } from '@texra-ai/worldline/schemas';

export interface CliHistoryEntry {
  readonly id: RunId;
  readonly timestamp: string;
  readonly agent: string;
  readonly model: string;
  /** The run's durable outcome (its `run.end`); null while none has
   *  landed, as for a run its process left interrupted. */
  readonly outcome: RunOutcome | null;
  /** How the run's status reads, as `texra history show`, `texra tasks` and
   *  the windows read it from the session view: interrupted, waiting on the
   *  user or running where `outcome` is still null. */
  readonly statusKey: RunStatusKey;
  /** Whether `texra resume` continues the run, as the listing derives it;
   *  independent of `outcome`: a failed run can continue. Resume surfaces
   *  show a blocked run's cause. */
  readonly continuation: AgentRunListingEntry['continuation'];
  /** What every surface names the run by (`RunView.title`): the user's
   *  title, else the model's, else its agent's label; on one line. */
  readonly title: string;
  /** Its first input file's name, `-` with none: a field of the JSON
   *  entry, which no surface titles a task by. */
  readonly inputBasename: string;
  /** A program's run, or a chat. */
  readonly kind: 'task' | 'chat';
  /** The user's or the model's title, absent before either: a field of the
   *  JSON entry; surfaces read `title`. */
  readonly description?: string;
}

interface CliHistoryDetails {
  readonly id: RunId;
  readonly outcome: RunOutcome | null;
  readonly continues: boolean;
  /** The run's launch facts as the session view holds them, and how its
   *  status reads (`@ui/copy/runStatus`). */
  readonly run: Pick<RunView, 'launchedAt' | 'parentId' | 'description'> & {
    readonly statusKey: RunStatusKey;
  };
  readonly config: AgentConfig | null;
  readonly result: RunEnd | null;
  readonly report: string | null;
  /** The files the run generated in its own folder. */
  readonly files: readonly RunFileEntry[];
  /** The workspace files its calls edited, by the path the `executions`
   *  tool reads them under. */
  readonly workspaceFiles: readonly RunFileEntry[];
  /** The model the run is on; `config.model` is its launch model. */
  readonly currentModel?: string;
}

export interface CliHistoryConversation {
  /** Whether `messages` is every non-empty message or only the latest. */
  readonly scope: 'transcript' | 'preview';
  readonly messageCount: number;
  readonly messages: readonly CliHistoryConversationMessage[];
}

export interface CliHistoryConversationMessage {
  readonly index: number;
  readonly role: string;
  readonly content: string;
  readonly truncated: boolean;
}

/** Rows the `/resume` form offers: the resumable runs, newest first, and
 *  beside them, with their cause, the runs this build cannot resume, so none
 *  vanishes unexplained. The cap is the resumable runs': a burst of blocked
 *  rows (say, after a format change) is bounded on its own and never pushes
 *  a selectable run off the list. Filtering and capping live together so a
 *  caller cannot honor one half of the rule. */
const RESUME_LIST_LIMIT = 50;
const BLOCKED_LIST_LIMIT = 10;

export function listResumableCliHistoryEntries<
  T extends Pick<CliHistoryEntry, 'continuation'>,
>(entries: readonly T[]): T[] {
  const listed: T[] = [];
  let continuable = 0;
  let blocked = 0;
  for (const entry of entries) {
    if (continuable === RESUME_LIST_LIMIT) break;
    if (entry.continuation.kind === 'continues') {
      listed.push(entry);
      continuable += 1;
    } else if (
      entry.continuation.kind === 'blocked' &&
      blocked < BLOCKED_LIST_LIMIT
    ) {
      listed.push(entry);
      blocked += 1;
    }
  }
  return listed;
}

/** The ids `given` names among `ids`: the one equal to it, else every one
 *  that starts with it. Empty text names none. */
export function taskIdsNamed<T extends string>(
  ids: readonly T[],
  given: string,
): readonly T[] {
  if (given === '') return [];
  const matches: T[] = [];
  for (const id of ids) {
    if (id === given) return [id];
    if (id.startsWith(given)) matches.push(id);
  }
  return matches;
}

/** The usage error for a prefix several tasks share. */
export const ambiguousTaskId = (count: number, given: string): CliUsageError =>
  new CliUsageError({
    message: `${count} tasks start with ${given}; give more of the ID.`,
  });

/**
 * The task a command's argument or a chat command names in this project:
 * its full id, or a prefix only one of the project's listed tasks has, as
 * `texra tasks` reads one among the service's. A prefix several share is a
 * usage error. Text no run here matches stands as given when it reads as an
 * id, so the caller says the task is not in this project; anything else is
 * not a task id.
 */
export const resolveTaskId = Effect.fn('cli.resolveTaskId')(function* (
  session: Session,
  given: string,
) {
  // The current view already indexes tasks by id. An exact match
  // needs neither a second setup read nor a search through other runs.
  const id = isRunId(given) ? given : undefined;
  if (id !== undefined) {
    const run = runViewOf(session.view.current(), id);
    if (
      run?.parentId === null &&
      run.identity.kind === 'agent' &&
      run.model !== null
    )
      return id;
  }
  // The runs `texra history list` shows: a prefix never names a child run,
  // which is reached by its full id.
  const listed = yield* session.listRuns;
  const [named, ...others] = taskIdsNamed(
    listed.map((entry) => entry.id),
    given,
  );
  if (named === undefined) {
    if (id !== undefined) return id;
    return yield* new CliUsageError({ message: `Invalid task id: ${given}` });
  }
  if (others.length > 0)
    return yield* ambiguousTaskId(others.length + 1, given);
  return named;
});

/** The history readers take the project's session
 *  (`CliPlatformServices.runSession`): this process's own, or the
 *  service's, whichever holds the runs. */
export const listCliHistoryEntries = Effect.fn('cli.listCliHistoryEntries')(
  function* (session: Session) {
    return (yield* session.listRuns).map((entry): CliHistoryEntry => {
      const firstInputFile = entry.inputFiles.at(0);
      return {
        id: entry.id,
        timestamp: new Date(entry.launchedAt).toISOString(),
        agent: entry.agentLabel,
        model: entry.model,
        outcome: entry.outcome,
        statusKey: runStatusKey(entry),
        continuation: entry.continuation,
        title: collapseWhitespace(entry.title),
        inputBasename: firstInputFile ? path.basename(firstInputFile) : '-',
        kind: runKindOf(entry.program),
        description: entry.description ?? undefined,
      };
    });
  },
);

export const readCliHistoryDetails = Effect.fn('cli.readCliHistoryDetails')(
  function* (session: Session, storage: string, id: RunId) {
    const records = session.records(id);
    const setup = yield* records.readSetup;
    if (!setup) return null;
    const { config, model, launchedAt, parentId, description, outcome } = setup;
    const { result, report, workspaceFiles, generatedFiles } =
      yield* Effect.all(
        {
          result: records.readRunEnd,
          report: records.readReport,
          workspaceFiles: records.readWorkspaceFiles,
          generatedFiles: listRunGeneratedFiles(id, storage),
        },
        { concurrency: 'unbounded' },
      );
    return {
      id,
      outcome,
      continues: config !== null && setup.continues,
      run: {
        launchedAt,
        parentId,
        description,
        statusKey: runStatusKey(setup),
      },
      config,
      result,
      report,
      files: generatedFiles,
      workspaceFiles,
      currentModel: config ? (model ?? undefined) : undefined,
    } satisfies CliHistoryDetails;
  },
);

/** One line a run. A label and a title are a model's or a person's text,
 *  so each is printed without control characters. */
export function formatCliHistoryText(
  entries: readonly CliHistoryEntry[],
): string {
  return entries
    .map((entry) =>
      [
        entry.id,
        entry.timestamp,
        collapseWhitespace(safeTerminalText(entry.agent)),
        historyStanding(entry),
        safeTerminalText(entry.title),
      ].join('\t'),
    )
    .join('\n');
}

/** A task id this project's store has no run under, for every command and
 *  chat step that looks one up by id: tasks are kept per project, so the
 *  usual cause is the wrong project. */
export function taskNotFoundText(
  id: RunId,
  { commandName, cwd }: TaskInvocation,
): string {
  return [
    `Task not found in project ${cwd}: ${id}`,
    `Tasks are scoped by --cwd; use the project from the original task or run \`${commandName} history list --cwd <project>\`.`,
  ].join('\n');
}

/**
 * The saved setup a resume of `id` continues under (`readRelaunchSetup`).
 * A run the project's store does not list is not found, as `texra history
 * show` says; one it cannot relaunch is a usage refusal that says how to
 * inspect it.
 */
export const readResumeSetup = Effect.fn('cli.readResumeSetup')(function* (
  session: Session,
  id: RunId,
  invocation: TaskInvocation,
) {
  const setup = yield* readRelaunchSetup(session, id).pipe(
    Effect.catchTag('Rejected', (rejection) =>
      Effect.fail(
        new CliUsageError({
          message: `${rejection.reason} Run \`${taskCommand(invocation, `history show ${id}`)}\` to inspect it.`,
        }),
      ),
    ),
  );
  if (setup === null)
    return yield* new CliUsageError({
      message: taskNotFoundText(id, invocation),
    });
  return setup;
});

/** What a run that continues can take: a finished conversation another
 *  message, anything else (interrupted, failed, cancelled) a resume. */
function continueNote(outcome: RunOutcome | null): string {
  return outcome === RUN_OUTCOME.COMPLETED ? 'can continue' : 'can resume';
}

/** How a listed run stands in `texra history`'s text and the `/resume`
 *  form: its status in the word every host gives it, and whether
 *  `texra resume` continues it. */
export function historyStanding(
  entry: Pick<CliHistoryEntry, 'outcome' | 'statusKey' | 'continuation'>,
): string {
  const status = runStatusLabel(entry.statusKey);
  return entry.continuation.kind === 'continues'
    ? `${status} (${continueNote(entry.outcome)})`
    : status;
}

export function formatCliHistoryDetailsText(
  details: CliHistoryDetails,
  conversation: CliHistoryConversation | null,
): string {
  const { config, run } = details;
  const model = details.currentModel ?? config?.model;
  // Worded as every host words it.
  const status = `${runStatusLabel(run.statusKey)}${
    details.continues ? ` (${continueNote(details.outcome)})` : ''
  }`;
  const lines = [
    `Run: ${details.id}`,
    `Status: ${status}`,
    `Timestamp: ${new Date(run.launchedAt).toISOString()}`,
    `Agent: ${config?.label ?? 'unknown'}`,
    `Model: ${model ?? 'unknown'}`,
  ];

  if (
    details.currentModel &&
    config?.model &&
    details.currentModel !== config.model
  ) {
    lines.push(`Startup model: ${config.model}`);
  }
  if (config) lines.push(`Kind: ${runKindOf(programOf(config)?.name ?? null)}`);
  if (run.parentId) lines.push(`Parent: ${run.parentId}`);
  if (run.description) lines.push(`Description: ${run.description}`);
  if (details.result) {
    lines.push(`Result: ${JSON.stringify(details.result)}`);
  }
  if (details.report) {
    lines.push('', 'Report:', details.report);
  }
  if (conversation) lines.push('', formatConversation(conversation));
  const shown = config ? serializeFilteredConfig(config) : '{}';
  lines.push('', 'Config:', shown);
  for (const [title, files] of [
    ['Files', details.files],
    ['Workspace files', details.workspaceFiles],
  ] as const) {
    lines.push('', `${title} (${files.length}):`);
    lines.push(
      ...(files.length
        ? files.map(
            (file) =>
              `${file.isDirectory ? '<dir>' : formatBytes(file.size)}\t${file.path}`,
          )
        : ['(none)']),
    );
  }
  // A description, a report, a message and a file name are a model's or a
  // person's text: none of it reaches the terminal as a control sequence.
  return safeTerminalText(lines.join('\n'));
}

/** A program's run, or a chat: what its launch config ran. */
function runKindOf(program: string | null): 'task' | 'chat' {
  return program !== null ? 'task' : 'chat';
}
