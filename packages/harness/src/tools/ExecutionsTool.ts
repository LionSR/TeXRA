/**
 * Query and manage run history, generated files and live processes.
 *
 * Every fact about a run — what it is, what it is called, how far it got, whose
 * child it is, what it still has to do — is read off the session view
 * (`SessionView`), and whether it is live here off the `RunRegistry`. The view
 * is the one reading of the durable rows, so this surface never resolves
 * parentage or a task list a second time.
 */

// Node imports
import * as nodePath from 'node:path';

// Third-party imports
import { Duration, Effect, FileSystem, Schema, Stream, ByteSize } from 'effect';

// Local imports
import { getRunRecords } from '@agent/storage/runOwnership';
import {
  listRunWorkspaceFiles,
  readRecordedWorkspaceFiles,
  resolveRunWorkspaceFilePath,
} from '@agent/storage/runWorkspaceFiles';
import { inRunSession, type RunToolCall } from '@agent/runtime/RunCall';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { RunRegistry } from '@agent/runtime/runRegistry';
import type { RunsShape } from '@agent/runtime/runs';
import { scriptRunCalls } from '@agent/runtime/scriptRun';
import {
  HISTORY_QUERY_PAGE_LIMIT_BYTES,
  HISTORY_QUERY_ROW_CAP,
} from '@agent/runtime/historyQuery/HistoryQuery';
import { HISTORY_VIEW_SUMMARY } from '@agent/runtime/historyQuery/views';
import { HistoryPageSchema } from '@agent/runtime/historyQuery/childSource';
import { WORKSPACE_STORAGE_LAYOUT } from '@common/storage/storageLayout';
import { SessionRoots, StorageFs } from '@platform/rootedFs';
import {
  EXECUTIONS_TOOL_NAME,
  isRunId,
  ToolError,
  type RunId,
  serializeFilteredConfig,
} from '@shared/schemas';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import type { SessionView } from '@shared/session/sessionView';
import { formatConversation } from '@shared/transcript/conversationFormat';
import { assertNoParentTraversal } from '@tools/pathResolution';
import { entryExists } from '@utils/files/fsEntryExists';
import {
  executed,
  ToolOutputSchema,
  type ToolAnswer,
} from '@tools/core/result';
import { readCompletedRunConversation } from '@agent/storage/completedRunArchive';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { readNormalizedFile } from '@utils/files/fsDurability';
import { getPathSegments } from '@utils/core/pathCore';
import {
  formatCount,
  formatUtcSecond,
  formatWordList,
  splitContentLines,
} from '@utils/text/stringUtils';

// Local file imports
import {
  ALL_KINDS,
  formatRunStatus,
  runDisplayCategory,
  type RunDisplayCategory,
} from './executionFormatters';
import { defineTool } from './core/definition';
import { formatFileView, type LineRange } from './formatting';
import { queryHistory } from './executions/queryAction';
import { showOutput } from './executions/processOutput';
import { listRunGeneratedFiles } from './executions/runGeneratedFiles';
import {
  EXECUTIONS_DEFAULT_LIMIT,
  ExecutionsToolInputSchema,
  type ExecutionsToolInput,
} from './executions/toolInput';
import { listExecutions } from './executions/executionListing';
import { missingRun, sendToRun } from './executions/send';
import { scriptCallsView } from './executions/scriptCallsView';

interface RunToolContext {
  readonly runId: RunId;
  /** The session's runs. */
  readonly runs: RunsShape;
}

/**
 * Block until one of `runIds` changes status, the caller's run is sent a
 * follow-up (a child's report, a peer's reply, the user breaking the wait),
 * or `timeoutSeconds` elapse — whichever comes first. Both are read off the
 * session's view stream against the view the wait started from: a status as
 * the phases, a follow-up as a `queuedFollowUps` id the caller did not hold.
 * The caller is inside this tool call, so nothing it is sent is taken before
 * the wait sees it, whoever sent it; a change landing after `initial` (the
 * view `runIds` were chosen on) still wakes it, since the stream's first
 * element is the view as it stands, and `done` is asked of every view.
 * The view stream ends with the session, which ends the wait too, and a
 * failed view update fails the wait at once instead of at the deadline.
 */
const awaitStatusChange = Effect.fn('ExecutionsTool.awaitStatusChange')(
  function* (
    context: RunToolContext,
    initial: SessionView,
    timeoutSeconds: number,
    runIds: readonly RunId[],
    done: (view: SessionView) => boolean,
  ) {
    const phase = (view: SessionView, id: RunId) => {
      const run = view.runs.get(id);
      return run?.outcome ?? run?.position;
    };
    const followUps = (view: SessionView) =>
      view.runs.get(context.runId)?.queuedFollowUps ?? [];
    const started = runIds.map((id) => phase(initial, id));
    const held = new Set(
      followUps(initial).map(({ followUpId }) => followUpId),
    );
    // The stream starts with the current view, so a wait that is already
    // over, or ends with no change of phase, is seen as soon as a view says so.
    yield* (yield* SessionViewAccess).changes.pipe(
      Stream.filter(
        (view) =>
          runIds.some((id, index) => phase(view, id) !== started[index]) ||
          followUps(view).some(({ followUpId }) => !held.has(followUpId)) ||
          done(view),
      ),
      Stream.runHead,
      Effect.timeoutOption(Duration.seconds(timeoutSeconds)),
    );
  },
);

interface SizedEntry {
  readonly path: string;
  readonly size: number;
  readonly isDirectory: boolean;
}

/**
 * Format entries as right-aligned "<size>  <path>" lines (`<dir>` for
 * directories). `/files` and `/workspace-files` render the same shape, and
 * both source listings already carry these fields, so each passes its entries
 * straight through.
 */
function formatSizedEntryLines(entries: readonly SizedEntry[]): string[] {
  return entries.map(({ isDirectory, size, path }) => {
    const bytes = `${formatCount(size)} bytes`;
    return `${(isDirectory ? '<dir>' : bytes).padStart(8)}  ${path}`;
  });
}
/** What a script's call resolves to: a query's page, any other action's
 *  output. */
const ExecutionsReturnsSchema = Schema.Union([
  HistoryPageSchema,
  ToolOutputSchema,
]);

type ExecutionsAction = ExecutionsToolInput['action'];
interface RouteRequest<A extends ExecutionsAction> {
  readonly context: RunToolContext;
  readonly input: Extract<ExecutionsToolInput, { action: A }>;
  /** The `{id}` segment's run (`/executions` names none and reads none). */
  readonly runId: RunId;
  /** The `{path}` segment, `/`-joined. */
  readonly rest: string;
}
type RouteHandler<A extends ExecutionsAction> = (
  request: RouteRequest<A>,
) => Effect.Effect<
  ToolAnswer<typeof ExecutionsReturnsSchema.Encoded>,
  Error,
  FileSystem.FileSystem | StorageFs | SessionServices
>;
type RouteActions = {
  readonly [A in ExecutionsAction]?: RouteHandler<A>;
};

/**
 * The one table of the paths the tool serves: the description and the
 * "Unknown path" error render from `path` and `summary`, a path accepts the
 * actions its row handles, and the "not valid here" error names the rows that
 * do. A `{…}` segment matches any one segment, a trailing `{path}` the rest.
 * `kinds` are the runs a run's summary lists a path for; a row without it
 * is listed for none.
 */
const EXECUTION_ROUTES: ReadonlyArray<{
  readonly path: string;
  readonly summary: string;
  readonly kinds?: readonly RunDisplayCategory[];
  readonly actions: RouteActions;
}> = [
  {
    path: '/executions',
    summary: 'List executions (paginated; use offset/limit for pages)',
    actions: {
      view: ({ context, input }) =>
        listExecutions(context.runId, input.offset, input.limit),
      wait: ({ context, input }) =>
        waitForRuns(context, input.timeout, input.ids).pipe(
          Effect.andThen(
            listExecutions(context.runId, input.offset, input.limit),
          ),
        ),
      query: ({ input }) => queryHistory(input.sql, input.params),
    },
  },
  {
    path: '/executions/{id}',
    summary: 'Execution summary (agent, model, timestamp, status, children)',
    actions: {
      view: ({ context, runId }) => showSummary(context, runId),
      wait: Effect.fn('wait')(function* ({ context, input, runId }) {
        yield* waitForRuns(context, input.timeout, [runId]);
        // The child's report still queued on the caller: this result
        // answers it, and its result consumes it with it.
        const { followUps } = yield* (yield* SessionLog).runRows(
          context.runId,
          'input',
        );
        const answered = followUps.flatMap(({ followUpId, content }) =>
          'delivery' in content &&
          content.from.kind === 'run' &&
          content.from.runId === runId
            ? [followUpId]
            : [],
        );
        const summary = yield* showSummary(context, runId);
        return { ...summary, consumedFollowUps: answered };
      }),
      kill: ({ context, runId }) => handleKill(context, runId),
      send: ({ context, input, runId }) =>
        sendToRun(context.runId, runId, input.message),
    },
  },
  {
    path: '/executions/{id}/config',
    summary: 'Agent configuration JSON',
    kinds: ALL_KINDS,
    actions: { view: ({ runId }) => showConfig(runId) },
  },
  {
    path: '/executions/{id}/conversation',
    summary: 'Full message history',
    kinds: ['agent', 'task', 'script'],
    actions: {
      view: ({ input, runId }) =>
        input.view_range
          ? Effect.fail(
              new ToolError(
                'Conversation pagination is message-based. Use offset and limit; view_range applies only to file and background-command output.',
              ),
            )
          : showConversation(runId, input.offset, input.limit),
    },
  },
  {
    path: '/executions/{id}/report',
    summary: 'Result report (persists after context compaction)',
    kinds: ALL_KINDS,
    actions: { view: ({ runId }) => showReport(runId) },
  },
  {
    path: '/executions/{id}/result',
    summary:
      'Final result envelope (JSON) for chaining; process result for background commands',
    kinds: ALL_KINDS,
    actions: { view: ({ runId }) => showResultMeta(runId) },
  },
  {
    path: '/executions/{id}/output',
    summary:
      'stdout/stderr of a background command, readable WHILE IT RUNS (report/result only exist once it finishes)',
    kinds: ['process'],
    actions: {
      view: ({ input, runId }) =>
        showOutput(runId, input.view_range ?? undefined),
    },
  },
  {
    path: '/executions/{id}/files',
    summary: 'Generated files',
    kinds: ['task'],
    actions: { view: ({ runId }) => listFiles(runId) },
  },
  {
    path: '/executions/{id}/files/{path}',
    summary: 'Read specific generated file',
    actions: {
      view: ({ input, runId, rest }) =>
        readFile(runId, rest, input.view_range ?? undefined),
    },
  },
  {
    path: '/executions/{id}/workspace-files',
    summary: 'Workspace files edited by tool-use runs',
    kinds: ['agent'],
    actions: {
      view: ({ runId }) => listWorkspaceFiles(runId),
    },
  },
  {
    path: '/executions/{id}/workspace-files/{path}',
    summary: 'Read a workspace file edited by a tool-use run',
    actions: {
      view: ({ input, runId, rest }) =>
        readWorkspaceFile(runId, rest, input.view_range ?? undefined),
    },
  },
];

/** The paths `action` runs on, as the route table states them: the
 *  description and the "not valid here" error both name them so. */
const pathsOf = (action: ExecutionsAction): string =>
  formatWordList(
    EXECUTION_ROUTES.filter(({ actions }) => actions[action]).map(
      ({ path }) => path,
    ),
    'or',
  );

/** A row's handler for `action`, read by a key the checker keeps paired. */
function handlerFor<A extends ExecutionsAction>(
  actions: RouteActions,
  action: A,
): RouteHandler<A> | undefined {
  return actions[action];
}

const EXECUTION_PATH_LIST = EXECUTION_ROUTES.map(
  ({ path, summary }) => `- ${path} - ${summary}`,
).join('\n');

const EXECUTION_ROUTE_PATTERNS = EXECUTION_ROUTES.map((route) => {
  const parts = route.path.split('/').slice(1);
  return { route, parts, greedy: parts.at(-1) === '{path}' };
});

/**
 * Every line of logic below is one Effect program. A storage or filesystem
 * read failure stays in the error channel: nothing here recovers from one,
 * and the tool runner surfaces the collaborator's own error.
 */
const executeExecutionsTool = Effect.fn('ExecutionsTool.call')(function* (
  { run }: RunToolCall,
  input: ExecutionsToolInput,
) {
  const context = { runId: run.runId, runs: yield* RunRegistry };
  const segments = getPathSegments(input.path);
  const route = EXECUTION_ROUTE_PATTERNS.find(
    ({ parts, greedy }) =>
      (greedy
        ? segments.length >= parts.length
        : segments.length === parts.length) &&
      parts.every((part, i) => part.startsWith('{') || part === segments[i]),
  )?.route;
  if (!route) {
    return yield* new ToolError(
      `Unknown path: ${input.path}.\nValid paths:\n${EXECUTION_PATH_LIST}`,
    );
  }
  const handle = handlerFor(route.actions, input.action);
  if (!handle) {
    return yield* new ToolError(
      `action='${input.action}' runs on ${pathsOf(input.action)}, not on ${route.path}.`,
    );
  }
  return yield* handle({
    context,
    input,
    runId: yield* resolveRunId(context, segments[1] ?? 'current'),
    rest: segments.slice(3).join('/'),
  });
});

function resolveRunId(
  context: RunToolContext,
  id: string,
): Effect.Effect<RunId, ToolError> {
  if (id === 'current') return Effect.succeed(context.runId);
  if (isRunId(id)) return Effect.succeed(id);
  return Effect.fail(
    new ToolError(`Invalid run ID format: ${id}. Expected hex string.`),
  );
}

/** Whether a wait on `runId` is over: no launch of it is in flight here
 *  (`RunsShape.get`), or it left the in-flight phases on `view`. A run
 *  launched here whose start has not been applied yet is running. */
const waitOver = (
  runs: RunsShape,
  view: SessionView,
  runId: RunId,
): boolean => {
  if (runs.get(runId) === undefined) return true;
  const run = view.runs.get(runId);
  return run !== undefined && run.outcome !== null;
};

/** Wait for runs to end, with timeout. */
const waitForRuns = Effect.fn('ExecutionsTool.waitForRuns')(function* (
  context: RunToolContext,
  timeout: number,
  ids?: readonly RunId[] | null,
) {
  const { runs } = context;
  const candidates = ids?.length ? ids : runs.get().map((r) => r.runId);
  const initial = (yield* SessionViewAccess).current();
  const pendingIds = [...new Set(candidates)].filter(
    (id) => !waitOver(runs, initial, id),
  );
  if (pendingIds.length === 0) return;

  yield* awaitStatusChange(context, initial, timeout, pendingIds, (view) =>
    pendingIds.every((id) => waitOver(runs, view, id)),
  );
});

/**
 * One line set for a live run and a finished one alike: the session view
 * answers for both, so there is no second summary shape to keep in step.
 *
 * The view is read cold, as the log holds it at this call (the live one
 * trails it), with the run's rows: nothing here reads its transcript, but
 * its status says when a row of its history is damaged, which a read of
 * those rows finds and the listing alone may not have met. A script's
 * calls are read from its rows (`scriptRunCalls`).
 */
const showSummary = Effect.fn('ExecutionsTool.showSummary')(function* (
  context: RunToolContext,
  runId: RunId,
) {
  const view = yield* (yield* SessionViewAccess).read([runId]);
  const run = view.runs.get(runId);

  // An open run is in the view; one launched here may not have opened yet.
  if (!run)
    return yield* missingRun(context.runs, runId, `Run not found: ${runId}`);

  // The report is a private record row, never part of the session view.
  const report = yield* getRunRecords(runId).readReport();
  const category = runDisplayCategory(run);
  // One line set for every run, running or finished, because one view
  // answers for both.
  const lines = [
    `Run ID: ${run.id}`,
    `Agent: ${run.label}`,
    `Category: ${category}`,
    ...(run.model === null ? [] : [`Model: ${run.model}`]),
    `Timestamp: ${new Date(run.launchedAt).toISOString()}`,
    `Status: ${formatRunStatus(run)}`,
    ...(run.description ? [`Description: ${run.description}`] : []),
    ...(run.parentId === null ? [] : [`Parent: ${run.parentId}`]),
  ];

  // A background script's calls, from its rows, under the same bounds.
  if (run.identity.kind === 'script') {
    const { calls } = yield* scriptRunCalls(runId);
    lines.push(
      '',
      'Script:',
      JSON.stringify(scriptCallsView(calls, run.holder === 'here'), null, 2),
    );
  }

  // The runs the view lists under it, in its own child ordering: a detached
  // or deleted child has already left `childIds`.
  const children = run.childIds.flatMap((id) => view.runs.get(id) ?? []);
  if (children.length > 0) {
    lines.push('', `Children (${children.length}):`);
    for (const child of children) {
      const desc = child.description ? `: ${child.description}` : '';
      lines.push(
        `  ${child.id}  ${formatUtcSecond(child.launchedAt)}  ${child.label}  [${formatRunStatus(child)}]${desc}`,
      );
    }
  }

  if (report) lines.push('', 'Result:', report);
  // The paths the route table serves below a run of its category.
  const paths = EXECUTION_ROUTES.flatMap(({ path, kinds }) =>
    kinds?.includes(category) ? [path.replace('{id}', runId)] : [],
  );
  lines.push('', `Available paths: ${paths.join(', ')}`);

  return executed(lines.join('\n'));
});

const handleKill = Effect.fn('ExecutionsTool.handleKill')(function* (
  context: RunToolContext,
  runId: RunId,
) {
  if (context.runId === runId) {
    return yield* new ToolError(`Cannot kill your own run (${runId}).`);
  }

  const { runs } = context;
  if (runs.get(runId) === undefined) {
    return yield* new ToolError(`Run ${runId} not found or already completed.`);
  }

  // Only your own children, by the attached parent the session view reads.
  const view = yield* (yield* SessionViewAccess).read([]);
  if (view.runs.get(runId)?.parentId !== context.runId) {
    return yield* new ToolError(
      `Cannot kill run ${runId}: not a child of this session.`,
    );
  }

  // Its children follow the session's stop policy (`RunRegistry.stop`).
  const success = yield* runs.stop(runId, 'user').pipe(Effect.uninterruptible);
  if (success) return executed(`Run ${runId} terminated.`);
  return yield* new ToolError(`Run ${runId} could not be terminated.`);
});

const showReport = Effect.fn('ExecutionsTool.showReport')(function* (
  runId: RunId,
) {
  const report = yield* getRunRecords(runId).readReport();
  if (!report) {
    return executed(
      `No report found for run ${runId}. Reports are persisted when subagents or background processes complete.`,
    );
  }
  return executed(report);
});

/**
 * Machine-readable final result for chaining a completed run into a
 * later stage without parsing the prose report.
 */
const showResultMeta = Effect.fn('ExecutionsTool.showResultMeta')(function* (
  runId: RunId,
) {
  const result = yield* getRunRecords(runId).readRunEnd();
  if (!result) {
    return executed(
      `No structured result recorded for ${runId} yet. It is written when the run completes.`,
    );
  }
  return executed(JSON.stringify(result, null, 2));
});

const showConfig = Effect.fn('ExecutionsTool.showConfig')(function* (
  runId: RunId,
) {
  const records = getRunRecords(runId);
  const record = yield* records.readRunRecord();

  if (!record) {
    return yield* new ToolError(`Config not found for run: ${runId}.`);
  }

  return executed(serializeFilteredConfig(record));
});

const showConversation = Effect.fn('ExecutionsTool.showConversation')(
  function* (runId: RunId, offset: number, limit: number) {
    const records = getRunRecords(runId);
    const conversation = yield* readCompletedRunConversation(
      runId,
      yield* SessionRoots,
    );

    // A checkpoint implies the `run.start` `exists` reads: it is seq 1 of
    // the run's aggregate.
    if (conversation.length === 0 && !(yield* records.exists())) {
      return yield* new ToolError(`Run not found: ${runId}`);
    }
    return executed(formatConversation(conversation, offset, limit));
  },
);

const listFiles = Effect.fn('ExecutionsTool.listFiles')(function* (
  runId: RunId,
) {
  const { storage } = yield* SessionRoots;
  const files = yield* listRunGeneratedFiles(runId, storage);
  if (files.length === 0) {
    return executed('No files generated for this run.');
  }

  const lines = formatSizedEntryLines(files);

  return executed(
    `Files in /executions/${runId}/files:\n\n${lines.join('\n')}`,
  );
});

const readFile = Effect.fn('ExecutionsTool.readFile')(function* (
  runId: RunId,
  filePath: string,
  viewRange?: LineRange,
) {
  const displayPath = `/executions/${runId}/files/${filePath}`;
  yield* assertNoParentTraversal(filePath);
  const storageFs = yield* StorageFs;
  const storagePath = nodePath.posix.join(
    WORKSPACE_STORAGE_LAYOUT.runs,
    runId,
    filePath,
  );
  if (!(yield* entryExists(storageFs, storagePath))) {
    return yield* new ToolError(`File not found: ${displayPath}`);
  }

  return yield* readFileContent(storageFs, storagePath, {
    directoryErrorPath: displayPath,
    resultPath: displayPath,
    viewRange,
  });
});

const listWorkspaceFiles = Effect.fn('ExecutionsTool.listWorkspaceFiles')(
  function* (runId: RunId) {
    const [record, paths] = yield* readRecordedWorkspaceFiles(runId);
    const entries = yield* listRunWorkspaceFiles(record, paths);

    if (entries.length === 0) {
      return executed(`No workspace files recorded for run ${runId}.`);
    }

    const lines = formatSizedEntryLines(entries);

    return executed(
      `Workspace files for /executions/${runId}/workspace-files:\n\n` +
        lines.join('\n'),
    );
  },
);

const readWorkspaceFile = Effect.fn('ExecutionsTool.readWorkspaceFile')(
  function* (runId: RunId, filePath: string, viewRange?: LineRange) {
    const [record, paths] = yield* readRecordedWorkspaceFiles(runId);
    const recordedPaths = new Set(
      paths.flatMap((candidate) => {
        const resolvedCandidate = resolveRunWorkspaceFilePath(
          record,
          candidate,
        );
        return resolvedCandidate ? [resolvedCandidate.path] : [];
      }),
    );
    const candidate = resolveRunWorkspaceFilePath(record, filePath);
    const resolved =
      candidate && recordedPaths.has(candidate.path) ? candidate : undefined;
    if (!resolved) {
      return yield* new ToolError(
        `Workspace file not found: /executions/${runId}/workspace-files/${filePath}`,
      );
    }

    return yield* readFileContent(
      yield* FileSystem.FileSystem,
      resolved.absolutePath,
      {
        directoryErrorPath: `/executions/${runId}/workspace-files/${filePath}`,
        resultPath: `/executions/${runId}/workspace-files/${resolved.path}`,
        viewRange,
      },
    );
  },
);

export const ExecutionsTool = defineTool({
  name: EXECUTIONS_TOOL_NAME,
  returns: ExecutionsReturnsSchema,
  description: `View run history and manage live runs.

Paths:
${EXECUTION_PATH_LIST}

Use "current" as {id} to access the active run.
Use offset/limit to paginate the /executions listing or conversation messages (default: offset 0, limit ${EXECUTIONS_DEFAULT_LIMIT}).
Use view_range: [start, end] to paginate file and background-command output content.
Use action: "wait" on ${pathsOf('wait')} to wait for a status change instead of polling.
Use action: "wait" with ids: ["id1", "id2", ...] on /executions to wait for any of the listed runs to change.
Use action: "kill" on ${pathsOf('kill')} to terminate a live run.
Use action: "send" with message on ${pathsOf('send')} to message any other run in this project: a run you started (it continues from the message), the run that started you, a sibling, or any other run. It reads the message after its current turn; an idle or ended run wakes to read it. A run that takes none (a headless one-shot run, a background command, an agent-CLI turn) refuses it.
Use action: "query" with sql on ${pathsOf('query')} to ask any question of this project's run history in one read-only SQLite statement (bind values with ? and params). In a script, query returns { columns, rows, more }; other actions return { output, summary }. Queries return at most ${HISTORY_QUERY_ROW_CAP} rows and refuse a JSON page larger than ${ByteSize.format(ByteSize.bytes(HISTORY_QUERY_PAGE_LIMIT_BYTES), { system: 'binary' })}; use LIMIT or substr() to narrow it. Children: SELECT * FROM runs WHERE parent_id = ?. Views:
${HISTORY_VIEW_SUMMARY}
The result of a run you launched is delivered automatically as a follow-up message.`,
  schema: ExecutionsToolInputSchema,
  execute: (input: ExecutionsToolInput) =>
    inRunSession((call) => executeExecutionsTool(call, input)),
});

/**
 * Shared stat → directory-guard → read → format tail for `readFile` and
 * `readWorkspaceFile`, which differ only in which filesystem resolves the
 * path: the session's rooted storage view for a run-storage path, the process
 * filesystem for an already-absolute workspace path (a workspace file may sit
 * in a worktree, outside every root). `directoryErrorPath` and `resultPath`
 * can differ (a workspace-file read reports the raw requested path on error
 * but the canonical resolved path on success).
 */
const readFileContent = Effect.fn('ExecutionsTool.readFileContent')(function* (
  fs: FileSystem.FileSystem,
  fullPath: string,
  {
    directoryErrorPath,
    resultPath,
    viewRange,
  }: {
    directoryErrorPath: string;
    resultPath: string;
    viewRange: LineRange | undefined;
  },
) {
  // A recorded file the user since deleted is an outcome the model reads, not
  // a defect.
  const unreadable = (cause: unknown) =>
    new ToolError(
      `Cannot read ${directoryErrorPath}: ${toErrorMessage(cause)}`,
    );
  const stats = yield* fs.stat(fullPath).pipe(Effect.mapError(unreadable));
  // A symlink to a directory counts, which is what the bitmask probe this
  // replaced answered for: the standard `stat` follows the link.
  if (stats.type === 'Directory') {
    return yield* new ToolError(
      `Path is a directory: ${directoryErrorPath}. Use without trailing path to list.`,
    );
  }

  const content = yield* readNormalizedFile(fs, fullPath).pipe(
    Effect.mapError(unreadable),
  );
  return formatFileView({
    path: resultPath,
    lines: splitContentLines(content),
    range: viewRange,
    maxLines: Infinity,
  });
});
