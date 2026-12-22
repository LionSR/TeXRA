/**
 * Query and manage run history, generated files and live processes.
 *
 * Every fact about a run — what it is, what it is called, how far it got, whose
 * child it is, what it still has to do — is read off the session view
 * (`SessionListing`), and whether it is live here off the `RunRegistry`. The view
 * is the one reading of the durable rows, so this surface never resolves
 * parentage or a task list a second time.
 */

// Node imports
import * as nodePath from 'node:path';

// Third-party imports
import { Duration, Effect, FileSystem, Schema, Stream } from 'effect';

// Local imports
import {
  readRunRecord,
  readRunReport,
  readRunEnd,
} from '@agent/storage/runOwnership';
import {
  listRunWorkspaceFiles,
  readRecordedWorkspaceFiles,
  resolveRunWorkspaceFilePath,
} from '@agent/storage/runWorkspaceFiles';
import { inRunSession, type RunToolCall } from '@agent/runtime/RunCall';
import { openProject, projectOfRun } from '@agent/runtime/peerSessions';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { RunRegistry } from '@agent/runtime/runRegistry';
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
  type RunFileEntry,
  type RunId,
  serializeFilteredConfig,
} from '@shared/schemas';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import type { RunRows } from '@shared/session/runRowsShape';
import { EXECUTIONS_CURRENT_RUN, type ExecutionsPath } from '@shared/toolUse';
import {
  isHeld,
  runViewOf,
  childRuns,
  type RunView,
  type SessionListing,
} from '@shared/session/sessionView';
import { formatConversation } from '@shared/transcript/conversationFormat';
import { assertNoParentTraversal } from '@tools/pathResolution';
import { entryExists } from '@utils/files/fsEntryExists';
import {
  executed,
  ToolOutputSchema,
  type ToolAnswer,
} from '@tools/core/result';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { getPathSegments } from '@utils/core/pathCore';
import {
  formatBytes,
  formatUtcSecond,
  formatWordList,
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
import { sendToRun } from './executions/send';
import { scriptCallsView } from './executions/scriptCallsView';

/** Format entries as right-aligned "<size>  <path>" lines (`<dir>` for
 *  directories), for `/files` and `/workspace-files` alike. */
function formatSizedEntryLines(entries: readonly RunFileEntry[]): string[] {
  return entries.map(
    ({ isDirectory, size, path }) =>
      `${(isDirectory ? '<dir>' : formatBytes(size)).padStart(8)}  ${path}`,
  );
}
/** What a script's call resolves to: a query's page, any other action's
 *  output. */
const ExecutionsReturnsSchema = Schema.Union([
  HistoryPageSchema,
  ToolOutputSchema,
]);

type ExecutionsAction = ExecutionsToolInput['action'];
interface RouteRequest<A extends ExecutionsAction> {
  /** The calling run. */
  readonly caller: RunId;
  readonly input: Extract<ExecutionsToolInput, { action: A }>;
}
/** What a path with an `{id}` segment is handed besides the request. */
interface RunTarget {
  /** The listing and run facts read together at this call. */
  readonly view: SessionListing;
  readonly facts: RunRows | null;
  /** The `{id}` segment's run, in `view`. */
  readonly run: RunView;
  /** The `{path}` segment, `/`-joined. */
  readonly rest: string;
}
type RouteHandler<A extends ExecutionsAction, Target> = (
  request: RouteRequest<A> & Target,
) => Effect.Effect<
  ToolAnswer<typeof ExecutionsReturnsSchema.Encoded>,
  Error,
  FileSystem.FileSystem | StorageFs | SessionServices
>;
type RouteActions<Target> = {
  readonly [A in ExecutionsAction]?: RouteHandler<A, Target>;
};

/** `/executions`, which names no one run. */
interface ListRoute {
  readonly path: ExecutionsPath;
  readonly summary: string;
  readonly kinds?: undefined;
  readonly actions: RouteActions<unknown>;
}
/** A path below one run: it serves the runs of its `kinds`. */
interface RunRoute {
  readonly path: ExecutionsPath;
  readonly summary: string;
  readonly kinds: readonly RunDisplayCategory[];
  readonly actions: RouteActions<RunTarget>;
}

/** Runs that record calls: a conversation, its edits. */
const CALLING_KINDS: readonly RunDisplayCategory[] = Object.freeze([
  'agent',
  'task',
  'script',
]);

const LIST_ROUTE: ListRoute = {
  path: '/executions',
  summary: 'List executions (paginated; use offset/limit for pages)',
  actions: {
    view: ({ caller, input }) =>
      listExecutions(caller, input.offset, input.limit, input.project),
    wait: ({ caller, input }) =>
      waitForRuns(caller, input.timeout, input.ids).pipe(
        Effect.andThen(listExecutions(caller, input.offset, input.limit)),
      ),
    query: ({ input }) => queryHistory(input.sql, input.params),
  },
};

const RUN_ROUTES: readonly RunRoute[] = [
  {
    path: '/executions/{id}',
    summary: 'Execution summary (agent, model, timestamp, status, children)',
    kinds: ALL_KINDS,
    actions: {
      view: (target) => showSummary(target),
      // Dispatch has waited already: the run is as the wait left it.
      wait: Effect.fn('wait')(function* (target) {
        const { caller, run } = target;
        // The child's report still queued on the caller: this result
        // answers it, and its result consumes it with it.
        const { followUps } = yield* (yield* SessionLog).inbox(caller);
        const answered = followUps.flatMap(({ followUpId, content }) =>
          'delivery' in content &&
          content.from.kind === 'run' &&
          content.from.runId === run.id
            ? [followUpId]
            : [],
        );
        const summary = yield* showSummary(target);
        return { ...summary, consumedFollowUps: answered };
      }),
      kill: ({ caller, run }) => handleKill(caller, run),
      send: ({ caller, input, run }) =>
        sendToRun(caller, run.id, input.message),
    },
  },
  {
    path: '/executions/{id}/config',
    summary: 'Agent configuration JSON',
    kinds: ALL_KINDS,
    actions: {
      view: Effect.fn('ExecutionsTool.showConfig')(function* ({ run, facts }) {
        const record = yield* readRunRecord(facts);

        if (!record) {
          return yield* new ToolError(`Config not found for run: ${run.id}.`);
        }

        return executed(serializeFilteredConfig(record));
      }),
    },
  },
  {
    path: '/executions/{id}/conversation',
    summary: 'Full message history',
    kinds: CALLING_KINDS,
    actions: {
      view: ({ input, run }) =>
        input.range
          ? Effect.fail(
              new ToolError(
                'Conversation pagination is message-based. Use offset and limit; range applies only to file and background-command output.',
              ),
            )
          : showConversation(run.id, input.offset, input.limit),
    },
  },
  {
    path: '/executions/{id}/report',
    summary: 'Result report (persists after context compaction)',
    kinds: ALL_KINDS,
    actions: {
      view: Effect.fn('ExecutionsTool.showReport')(function* ({ run, facts }) {
        const report = yield* readRunReport(facts);
        if (!report) {
          return executed(
            `No report found for run ${run.id}. Reports are persisted when subagents or background processes complete.`,
          );
        }
        return executed(report);
      }),
    },
  },
  {
    path: '/executions/{id}/result',
    summary:
      'Final result envelope (JSON) for chaining; process result for background commands',
    kinds: ALL_KINDS,
    actions: {
      view: Effect.fn('ExecutionsTool.showResultMeta')(function* ({
        run,
        facts,
      }) {
        const result = yield* readRunEnd(facts);
        if (!result) {
          return executed(
            `No structured result recorded for ${run.id} yet. It is written when the run completes.`,
          );
        }
        return executed(JSON.stringify(result, null, 2));
      }),
    },
  },
  {
    path: '/executions/{id}/output',
    summary:
      'stdout/stderr of a background command, readable WHILE IT RUNS (report/result only exist once it finishes)',
    kinds: ['process'],
    actions: {
      view: ({ input, run }) => showOutput(run, input.range ?? undefined),
    },
  },
  {
    path: '/executions/{id}/files',
    summary: 'Generated files',
    kinds: ALL_KINDS,
    actions: { view: ({ run }) => listFiles(run.id) },
  },
  {
    path: '/executions/{id}/files/{path}',
    summary: 'Read specific generated file',
    kinds: ALL_KINDS,
    actions: {
      view: ({ input, run, rest }) =>
        readFile(run.id, rest, input.range ?? undefined),
    },
  },
  {
    path: '/executions/{id}/workspace-files',
    summary: 'Workspace files edited by tool-use runs',
    kinds: CALLING_KINDS,
    actions: {
      view: ({ run, facts }) => listWorkspaceFiles(run.id, facts),
    },
  },
  {
    path: '/executions/{id}/workspace-files/{path}',
    summary: 'Read a workspace file edited by a tool-use run',
    kinds: CALLING_KINDS,
    actions: {
      view: ({ input, run, facts, rest }) =>
        readWorkspaceFile(run.id, facts, rest, input.range ?? undefined),
    },
  },
];

/**
 * The one table of the paths the tool serves: the description and the
 * "Unknown path" error render from `path` and `summary`, a path accepts the
 * actions its row handles, and the "not valid here" error names the rows that
 * do. A `{…}` segment matches any one segment, a trailing `{path}` the rest.
 * A path below a run serves the runs of its `kinds`, and a run's summary
 * lists those one segment below it.
 */
const EXECUTION_ROUTES: ReadonlyArray<ListRoute | RunRoute> = [
  LIST_ROUTE,
  ...RUN_ROUTES,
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
function handlerFor<A extends ExecutionsAction, Target>(
  actions: RouteActions<Target>,
  action: A,
): RouteHandler<A, Target> | undefined {
  return actions[action];
}

/** The rejection of `action` on a row that does not handle it. */
const actionNotHere = (action: ExecutionsAction, path: string) =>
  new ToolError(
    `action='${action}' runs on ${pathsOf(action)}, not on ${path}.`,
  );

const EXECUTION_PATH_LIST = EXECUTION_ROUTES.map(
  ({ path, summary }) => `- ${path} - ${summary}`,
).join('\n');

const EXECUTION_ROUTE_PATTERNS = EXECUTION_ROUTES.map((route) => {
  const parts = route.path.split('/').slice(1);
  return { route, parts, greedy: parts.at(-1) === '{path}' };
});

/**
 * The paths one segment below `run` that serve a run of its category, as a
 * summary lists them and a rejection names them; a `{path}` read is reached
 * through its listing.
 */
function pathsBelow(run: RunView): string[] {
  const category = runDisplayCategory(run);
  return EXECUTION_ROUTE_PATTERNS.flatMap(({ route, parts }) =>
    parts.length === 3 && route.kinds?.includes(category)
      ? [route.path.replace('{id}', run.id)]
      : [],
  );
}

/**
 * Every line of logic below is one Effect program. A storage or filesystem
 * read failure stays in the error channel: nothing here recovers from one,
 * and the tool runner surfaces the collaborator's own error.
 */
const executeExecutionsTool = Effect.fn('ExecutionsTool.call')(function* (
  { run }: RunToolCall,
  input: ExecutionsToolInput,
) {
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
  const request = { caller: run.runId, input };
  if (route.kinds === undefined) {
    const handle = handlerFor(route.actions, input.action);
    if (!handle) return yield* actionNotHere(input.action, route.path);
    return yield* handle(request);
  }
  const handle = handlerFor(route.actions, input.action);
  if (!handle) return yield* actionNotHere(input.action, route.path);
  const runId = yield* resolveRunId(
    run.runId,
    segments[1] ?? EXECUTIONS_CURRENT_RUN,
  );
  if ('project' in input && input.project != null)
    return yield* new ToolError('project applies to /executions only.');
  // A wait reads the run as the wait leaves it, so a run launched here that
  // has not opened yet is waited for rather than refused.
  if (input.action === 'wait')
    yield* waitForRuns(run.runId, input.timeout, [runId]);
  // A message goes to a run of any open project, and nothing else does.
  const project =
    input.action === 'send' ? yield* projectOfRun(runId) : undefined;
  const target = yield* project === undefined
    ? readRun(runId)
    : Effect.provide(readRun(runId), yield* openProject(project));
  const category = runDisplayCategory(target.run);
  if (!route.kinds.includes(category)) {
    return yield* new ToolError(
      `${route.path.replace('{id}', target.run.id)} does not serve a ${category} run. Paths for this run: ${formatWordList(pathsBelow(target.run), 'and')}.`,
    );
  }
  return yield* handle({
    ...request,
    ...target,
    rest: segments.slice(3).join('/'),
  });
});

function resolveRunId(
  caller: RunId,
  id: string,
): Effect.Effect<RunId, ToolError> {
  if (id === EXECUTIONS_CURRENT_RUN) return Effect.succeed(caller);
  if (isRunId(id)) return Effect.succeed(id);
  return Effect.fail(
    new ToolError(`Invalid run ID format: ${id}. Expected hex string.`),
  );
}

/** The one rejection of a run id no run answers to. */
const runNotFound = (runId: RunId) =>
  new ToolError(
    `Run not found: ${runId}. List the project's runs to choose one.`,
  );

/**
 * The run and its status as of this call. No path needs its transcript
 * to resolve a target.
 * A run the view does not hold is rejected, as not found unless it was
 * launched here and has not opened yet (it is born with its opening, so it
 * has no rows, but it is no unknown run).
 */
export const readRun = Effect.fn('ExecutionsTool.readRun')(function* (
  runId: RunId,
) {
  const views = yield* SessionViewAccess;
  const view = yield* views.latest;
  const run = runViewOf(view, runId);
  if (run) return { view, run, facts: views.record(runId) ?? null };
  if ((yield* RunRegistry).get(runId) !== undefined) {
    return yield* new ToolError(
      `Run '${runId}' has not started yet; retry in a moment.`,
    );
  }
  return yield* runNotFound(runId);
});

/** Wait for a change to any requested run, a new message to the caller
 *  or the end of all local launches. An empty selection means all runs
 *  held here at the start of the wait. */
export const waitForRuns = Effect.fn('ExecutionsTool.waitForRuns')(function* (
  caller: RunId,
  timeout: number,
  ids?: readonly RunId[] | null,
) {
  const runs = yield* RunRegistry;
  const views = yield* SessionViewAccess;
  const initial = yield* views.latest;
  const pending = new Map<RunId, RunView | undefined>();
  for (const id of ids?.length ? ids : runs.heldIds()) {
    const run = runViewOf(initial, id);
    if (runs.get(id) === undefined) {
      if (!run) return yield* runNotFound(id);
    } else if (run?.standing.kind !== 'ended') {
      // A local launch may not have published its first row yet.
      pending.set(id, run);
    }
  }
  if (!pending.size) return;

  // The caller cannot consume messages while it is in this tool call.
  const followUps = (view: SessionListing) =>
    runViewOf(view, caller)?.queuedFollowUps ?? [];
  const held = new Set(followUps(initial).map(({ followUpId }) => followUpId));
  yield* views.reader.listingsFor([caller, ...pending.keys()]).pipe(
    Stream.filter((view) => {
      if (followUps(view).some(({ followUpId }) => !held.has(followUpId)))
        return true;
      let active = false;
      for (const [id, before] of pending) {
        const after = runViewOf(view, id);
        // A run can finish and resume, or pass through a wait for input,
        // between two reads that both show it running.
        if (
          before !== after &&
          (before?.activation !== after?.activation ||
            before?.forkPoint !== after?.forkPoint ||
            before?.standing.kind !== after?.standing.kind)
        )
          return true;
        active ||= runs.get(id) !== undefined;
      }
      return !active;
    }),
    Stream.runHead,
    Effect.timeoutOption(Duration.seconds(timeout)),
  );
});

/**
 * One line set for a live run and a finished one alike: the session view
 * answers for both, so there is no second summary shape to keep in step.
 */
const showSummary = Effect.fn('ExecutionsTool.showSummary')(function* ({
  view,
  run,
  facts,
}: RunTarget) {
  const runId = run.id;
  // The report is a private record row, never part of the session view.
  const report = yield* readRunReport(facts);
  const category = runDisplayCategory(run);
  // One line set for every run, running or finished, because one view
  // answers for both.
  const lines = [
    `Run ID: ${run.id}`,
    `Agent: ${run.label}`,
    `Category: ${category}`,
    ...(run.model === null ? [] : [`Model: ${run.model}`]),
    `Timestamp: ${formatUtcSecond(run.launchedAt)}`,
    `Status: ${formatRunStatus(run)}`,
    ...(run.description ? [`Description: ${run.description}`] : []),
    ...(run.parentId === null ? [] : [`Parent: ${run.parentId}`]),
  ];

  // A background script's calls, from its rows, under the same bounds.
  if (run.identity.kind === 'script') {
    const { calls } = yield* (yield* SessionLog).scriptCalls(runId);
    lines.push(
      '',
      'Script:',
      JSON.stringify(scriptCallsView(calls, isHeld(run)), null, 2),
    );
  }

  // The runs the view lists under it, in its own child ordering: a detached
  // or deleted child has already left `childIds`.
  const children = childRuns(view, run);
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
  lines.push('', `Available paths: ${pathsBelow(run).join(', ')}`);

  return executed(lines.join('\n'));
});

const handleKill = Effect.fn('ExecutionsTool.handleKill')(function* (
  caller: RunId,
  run: RunView,
) {
  const runId = run.id;
  if (caller === runId) {
    return yield* new ToolError(`Cannot kill your own run (${runId}).`);
  }

  const runs = yield* RunRegistry;
  if (runs.get(runId) === undefined) {
    return yield* new ToolError(`Run ${runId} is not running here.`);
  }

  // Only your own children, by the attached parent the session view reads.
  if (run.parentId !== caller) {
    return yield* new ToolError(
      `Cannot kill run ${runId}: not a child of this session.`,
    );
  }

  // Its children follow the session's stop policy (`RunRegistry.stop`).
  const success = yield* runs.stop(run, 'user').pipe(Effect.uninterruptible);
  if (success) return executed(`Run ${runId} terminated.`);
  return yield* new ToolError(`Run ${runId} could not be terminated.`);
});

/** One page of a run's messages: from `offset`, or the newest without one. */
export const showConversation = Effect.fn('ExecutionsTool.showConversation')(
  function* (runId: RunId, offset: number | null | undefined, limit: number) {
    const log = yield* SessionLog;
    const start =
      offset ??
      Math.max(
        0,
        (yield* log.conversation(runId, { offset: 0, limit: 0 })).count - limit,
      );
    const page = yield* log.conversation(runId, { offset: start, limit });
    return executed(formatConversation(page));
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

  return yield* readFileContent(storageFs, storagePath, displayPath, viewRange);
});

const listWorkspaceFiles = Effect.fn('ExecutionsTool.listWorkspaceFiles')(
  function* (runId: RunId, facts: RunRows | null) {
    const [root, paths] = yield* readRecordedWorkspaceFiles(runId, facts);
    const entries = yield* listRunWorkspaceFiles(root, paths);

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
  function* (
    runId: RunId,
    facts: RunRows | null,
    filePath: string,
    viewRange?: LineRange,
  ) {
    const [root, paths] = yield* readRecordedWorkspaceFiles(runId, facts);
    const recordedPaths = new Set(
      paths.flatMap((candidate) => {
        const resolvedCandidate = resolveRunWorkspaceFilePath(root, candidate);
        return resolvedCandidate ? [resolvedCandidate.path] : [];
      }),
    );
    const candidate = resolveRunWorkspaceFilePath(root, filePath);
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
      `/executions/${runId}/workspace-files/${resolved.path}`,
      viewRange,
    );
  },
);

export const ExecutionsTool = defineTool({
  name: EXECUTIONS_TOOL_NAME,
  returns: ExecutionsReturnsSchema,
  description: `View run history and manage live runs.

Paths:
${EXECUTION_PATH_LIST}

Set {id} to "${EXECUTIONS_CURRENT_RUN}" for this run. Each run summary lists valid paths. Page lists and conversations with offset/limit (defaults 0/${EXECUTIONS_DEFAULT_LIMIT}), files and command output with range: [start, end].

Actions:
- "wait" on ${pathsOf('wait')} waits for a status change. On /executions, pass ids to wait for any listed run.
- "kill" on ${pathsOf('kill')} stops a live run.
- "send" on ${pathsOf('send')} delivers message to another run after its turn or wakes it if idle or ended. Headless one-shot runs, background commands and delegated agent-CLI turns reject messages. /executions names the other open projects: pass project to list one's runs. The user approves each message to one.
- "query" on ${pathsOf('query')} runs one read-only SQLite statement in sql. Bind ? with params, e.g. SELECT * FROM runs WHERE parent_id = ?. Use LIMIT or substr() to fit ${HISTORY_QUERY_ROW_CAP} rows and ${formatBytes(HISTORY_QUERY_PAGE_LIMIT_BYTES)} of JSON. Scripts get { columns, rows, more } for queries and { output, summary } otherwise.

Views:
${HISTORY_VIEW_SUMMARY}
Background results arrive as follow-ups. For an independent task, wait for a status change and read its conversation.`,
  schema: ExecutionsToolInputSchema,
  execute: (input: ExecutionsToolInput) =>
    inRunSession((call) => executeExecutionsTool(call, input)),
});

/**
 * Shared stat → directory-guard → read → format tail for `readFile` and
 * `readWorkspaceFile`, which differ only in which filesystem resolves the
 * path: the session's rooted storage view for a run-storage path, the process
 * filesystem for an already-absolute workspace path (a workspace file may sit
 * in a worktree, outside every root). `displayPath` is the path the model
 * reads in the result and in an error alike.
 */
const readFileContent = Effect.fn('ExecutionsTool.readFileContent')(function* (
  fs: FileSystem.FileSystem,
  fullPath: string,
  displayPath: string,
  viewRange: LineRange | undefined,
) {
  // A recorded file the user since deleted is an outcome the model reads, not
  // a defect.
  const unreadable = (cause: unknown) =>
    new ToolError(`Cannot read ${displayPath}: ${toErrorMessage(cause)}`);
  const stats = yield* fs.stat(fullPath).pipe(Effect.mapError(unreadable));
  // A symlink to a directory counts, which is what the bitmask probe this
  // replaced answered for: the standard `stat` follows the link.
  if (stats.type === 'Directory') {
    return yield* new ToolError(
      `Path is a directory: ${displayPath}. Use without trailing path to list.`,
    );
  }

  return yield* formatFileView({
    path: displayPath,
    content: { fs, file: fullPath },
    range: viewRange,
  }).pipe(Effect.mapError(unreadable));
});
