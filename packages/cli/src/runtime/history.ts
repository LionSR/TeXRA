import * as path from 'node:path';

import { Effect } from 'effect';

import {
  isRunId,
  programOf,
  RUN_OUTCOME,
  type RunId,
  type RunOutcome,
  serializeFilteredConfig,
  type AgentRunListingEntry,
} from '@texra-ai/worldline/schemas';
import type { RunEnd, Session } from '@texra-ai/worldline';
import {
  listRunGeneratedFiles,
  type RunGeneratedFile,
} from '@texra-ai/worldline/host';
import { formatBytes } from '@ui/copy/format';
import { runStatus, runStatusLabel } from '@ui/copy/runStatus';
import type { RunStatusKey } from '@texra/shared/session/runStatusKey';

import { formatCliHistorySubject } from './historyLabels';
import { CliUsageError } from './platform/cliContext';
import {
  createConversationPreview,
  createConversationTranscript,
  formatConversation,
} from './history/conversationFormat';
import type { RunView, AgentConfig } from '@texra-ai/worldline/schemas';

/** A run's generated files and its edited workspace files render alike.
 *  First group wins on a path collision; generated output precedes workspace. */
function mergeHistoryFiles(
  ...fileGroups: readonly (readonly RunGeneratedFile[])[]
): RunGeneratedFile[] {
  const files = new Map<string, RunGeneratedFile>();
  for (const group of fileGroups) {
    for (const file of group) {
      if (!files.has(file.path)) files.set(file.path, file);
    }
  }
  return [...files.values()].toSorted((a, b) => a.path.localeCompare(b.path));
}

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
   *  user or running where `outcome` is still null. A listed run the view
   *  holds nothing of reads as its `outcome`, so null only when that is. */
  readonly statusKey: RunStatusKey | null;
  /** Whether `texra resume` continues the run, as the listing derives it;
   *  independent of `outcome`: a failed run can continue. Resume surfaces
   *  show a blocked run's cause. */
  readonly continuation: AgentRunListingEntry['continuation'];
  readonly inputBasename: string;
  /** A program's run, or a chat. */
  readonly kind: 'task' | 'chat';
  readonly description?: string;
}

interface CliHistoryDetails {
  readonly id: RunId;
  readonly outcome: RunOutcome | null;
  readonly continues: boolean;
  /** The run's launch facts as the session view holds them, and how its
   *  status reads (`@ui/copy/runStatus`). */
  readonly run:
    | (Pick<RunView, 'launchedAt' | 'parentId' | 'description'> & {
        readonly statusKey: RunStatusKey;
      })
    | null;
  readonly config: AgentConfig | null;
  readonly result: RunEnd | null;
  readonly report: string | null;
  /** The whole conversation when the caller asked for it, else a preview. */
  readonly conversation: CliHistoryConversation | null;
  readonly files: readonly RunGeneratedFile[];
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

/** The usage error for text that is not a task id, for a command's
 *  argument and a chat command's alike. */
export const invalidTaskId = (raw: string): CliUsageError =>
  new CliUsageError({ message: `Invalid task id: ${raw}` });

/** The task id a command was given, refused as a usage error when it does
 *  not parse, before the command opens anything. */
export function requireTaskId(raw: string): RunId {
  if (!isRunId(raw)) throw invalidTaskId(raw);
  return raw;
}

/** The history readers take the project's session
 *  (`CliPlatformServices.runSession`): this process's own, or the
 *  service's, whichever holds the runs. */
export const listCliHistoryEntries = Effect.fn('cli.listCliHistoryEntries')(
  function* (session: Session) {
    const [listed, view] = yield* Effect.all(
      [session.listRuns, session.view.read([])],
      { concurrency: 2 },
    );
    return listed.map((entry) => {
      const run = view.runs.get(entry.id);
      return toCliHistoryEntry(entry, run ? runStatus(run).key : entry.outcome);
    });
  },
);

export const readCliHistoryDetails = Effect.fn('cli.readCliHistoryDetails')(
  function* (
    session: Session,
    storage: string,
    id: RunId,
    options: { includeFullConversation?: boolean } = {},
  ) {
    const records = session.records(id);
    const {
      config,
      view,
      result,
      report,
      conversation,
      workspaceFiles,
      rowsContinue,
      generatedFiles,
    } = yield* Effect.all(
      {
        config: records.readConfig,
        // The listing alone: every fact read off the view is a listing fact.
        view: session.view.read([]),
        result: records.readRunEnd,
        report: records.readReport,
        conversation: records.readConversation,
        workspaceFiles: records.readWorkspaceFiles,
        rowsContinue: records.readContinues,
        generatedFiles: listRunGeneratedFiles(id, storage),
      },
      { concurrency: 8 },
    );
    const run = view.runs.get(id);
    if (!run && !config && conversation.length === 0 && !rowsContinue) {
      return null;
    }
    // The model the run is on, as the view derives it for the listing too.
    const currentModel = config ? (run?.model ?? undefined) : undefined;
    // Whether `texra resume` takes it: its rows hold a point it continues
    // from, and its config to continue under (a run with none is corrupt).
    const continues = config !== null && rowsContinue;
    const shownConversation = options.includeFullConversation
      ? createConversationTranscript(conversation)
      : createConversationPreview(conversation);
    const files = mergeHistoryFiles(
      generatedFiles,
      workspaceFiles.map((file) => ({
        path: `workspace/${file.path}`,
        size: file.size,
        isDirectory: file.isDirectory,
      })),
    );

    return {
      id,
      outcome: run?.outcome ?? null,
      continues,
      run: run
        ? {
            launchedAt: run.launchedAt,
            parentId: run.parentId,
            description: run.description,
            statusKey: runStatus(run).key,
          }
        : null,
      config,
      result,
      report,
      conversation: shownConversation,
      files,
      currentModel,
    } satisfies CliHistoryDetails;
  },
);

export function formatCliHistoryText(
  entries: readonly CliHistoryEntry[],
): string {
  return entries
    .map((entry) =>
      [
        entry.id,
        entry.timestamp,
        entry.agent,
        historyStanding(entry),
        formatCliHistorySubject(entry, '-'),
      ].join('\t'),
    )
    .join('\n');
}

/** A task id this project's store has no run under, for every command and
 *  chat step that looks one up by id: tasks are kept per project, so the
 *  usual cause is the wrong project. */
export function taskNotFoundText(id: RunId, cwd: string): string {
  return [
    `Task not found in project ${cwd}: ${id}`,
    'Tasks are scoped by --cwd; use the project from the original task or run `texra history list --cwd <project>`.',
  ].join('\n');
}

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
  const status =
    entry.statusKey === null ? 'No outcome' : runStatusLabel(entry.statusKey);
  return entry.continuation.kind === 'continues'
    ? `${status} (${continueNote(entry.outcome)})`
    : status;
}

export function formatCliHistoryDetailsText(
  details: CliHistoryDetails,
): string {
  const { config, run } = details;
  const model = details.currentModel ?? config?.model;
  // Worded as every host words it.
  const status = `${run ? runStatusLabel(run.statusKey) : 'Unknown'}${
    details.continues
      ? ` (${run ? continueNote(details.outcome) : 'can continue'})`
      : ''
  }`;
  const lines = [
    `Run: ${details.id}`,
    `Status: ${status}`,
    `Timestamp: ${run ? new Date(run.launchedAt).toISOString() : 'unknown'}`,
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
  if (config) lines.push(`Kind: ${runKindOf(config)}`);
  if (run?.parentId) lines.push(`Parent: ${run.parentId}`);
  if (run?.description) lines.push(`Description: ${run.description}`);
  if (details.result) {
    lines.push(`Result: ${JSON.stringify(details.result)}`);
  }
  if (details.report) {
    lines.push('', 'Report:', details.report);
  }
  // The report already says what a preview's last message would.
  if (
    details.conversation &&
    (details.conversation.scope === 'transcript' || !details.report)
  ) {
    lines.push('', formatConversation(details.conversation));
  }
  const shown = config ? serializeFilteredConfig(config) : '{}';
  const files = details.files.map(
    (file) =>
      `${file.isDirectory ? '<dir>' : formatBytes(file.size)}\t${file.path}`,
  );
  lines.push('', 'Config:', shown, '', `Files (${files.length}):`);
  lines.push(...(files.length ? files : ['(none)']));
  return lines.join('\n');
}

function toCliHistoryEntry(
  entry: AgentRunListingEntry,
  statusKey: RunStatusKey | null,
): CliHistoryEntry {
  const config = entry.record;
  const firstInputFile = config.inputFiles.at(0);
  const inputBasename = firstInputFile ? path.basename(firstInputFile) : '-';
  return {
    id: entry.id,
    timestamp: entry.timestamp,
    agent: config.label,
    // The listing's record is the run's newest config: the model it is on.
    model: config.model,
    outcome: entry.outcome,
    statusKey,
    continuation: entry.continuation,
    inputBasename,
    kind: runKindOf(config),
    description: entry.description,
  };
}

/** A program's run, or a chat: what its launch config ran. */
function runKindOf(config: AgentConfig): 'task' | 'chat' {
  return programOf(config) !== null ? 'task' : 'chat';
}
