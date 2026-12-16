// Third-party imports
import { Effect, FileSystem, HashMap, Path, Schema } from 'effect';
import {
  acceptsFollowUp,
  runViewOf,
  runStatusKey,
  headExcerpt,
  Rejected,
  type RunView,
} from '@texra-ai/worldline/schemas';
import { formatConversationMessage } from '@texra-ai/worldline/host';
import type { Session } from '@texra-ai/worldline';
import {
  defineTool,
  ToolContext,
  ToolError,
} from '@texra-ai/worldline/plugins';

// Local imports
import { entryAgent } from '@texra/agent/entryAgent';
import { decodeLaunchConfig } from '@texra/controllers/session/launchConfig';
import type { Dialogs } from '@texra/hosts/uiHosts';
import { projectName } from '@texra/shared/session/hostSnapshot';
import { runSection, runStatusLabel } from '@ui/copy/runStatus';
import {
  CoordinateRequestSchema,
  ProjectsInput,
  ProjectsResult,
  ProjectExecutionsInput,
  ProjectExecutionsResult,
  TaskInput,
  TaskResult,
  EditorHost,
  type EditorCapability,
} from './editorHost';

const capability = 'coordinate' satisfies EditorCapability;
const call = Effect.fn('coordinate.call')(function* <A extends Schema.Json>(
  input: typeof CoordinateRequestSchema.fields.input.Type,
  returns: Schema.Schema<A>,
) {
  const { env } = yield* ToolContext;
  const coordinate = (yield* EditorHost).at(env.roots.storage).coordinate;
  if (!coordinate)
    return yield* new ToolError(
      'Open Coordinator in TeXRA desktop to manage projects.',
    );
  const result = yield* coordinate({ input, runId: env.run.runId }).pipe(
    Effect.mapError((error) => new ToolError(error.message)),
  );
  if (!Schema.is(returns)(result))
    return yield* new ToolError('Unexpected Coordinator response.');
  return {
    status: 'executed' as const,
    output: JSON.stringify(result),
    value: result,
  };
});

export const ProjectsTool = defineTool({
  name: 'projects',
  hostCapability: capability,
  requiresApproval: 'inBody',
  description:
    'List live open, active, remembered (next launch) and recent project paths. Use an absolute folder path to open without switching, show to open and switch, or close to remove an idle project from the sidebar without deleting files or history. Changes require confirmation.',
  schema: ProjectsInput,
  returns: ProjectsResult,
  execute: (request) => call({ action: 'projects', request }, ProjectsResult),
});
export const ProjectExecutionsTool = defineTool({
  name: 'project_executions',
  hostCapability: capability,
  description:
    'Read one open project by absolute path. List executions including finished children, or use a task ID for conversation, workspace file metadata or report. Pages use zero-based offset and limit (default 20, max 50). Continue at next until null. Read only.',
  schema: ProjectExecutionsInput,
  returns: ProjectExecutionsResult,
  execute: (request) =>
    call({ action: 'executions', request }, ProjectExecutionsResult),
});
export const CoordinateTool = defineTool({
  name: 'coordinate',
  hostCapability: capability,
  requiresApproval: 'inBody',
  description:
    'Coordinate tasks in open TeXRA projects. List recent tasks and active subtasks (all tasks for a specified project). Use the exact project path and task ID for result (latest reply) or send (follow-up on the same thread if acceptsMessages). Start creates a new task. Both writes ask for confirmation. A queued message is not a reply.',
  schema: TaskInput,
  returns: TaskResult,
  execute: (input) => call(input, TaskResult),
});

const activeRun = (run: RunView) => {
  const section = runSection(run);
  return section === 'running' || section === 'waiting';
};
const recentFirst = (a: RunView, b: RunView) =>
  b.lastTimestamp - a.lastTimestamp || a.createdAt - b.createdAt;
const summary = (run: RunView) => ({
  task: run.id,
  title: headExcerpt(run.title, 160),
  status: runStatusLabel(runStatusKey(run)),
  updated: run.lastTimestamp,
  acceptsMessages: acceptsFollowUp(run),
});
const notOpen = () =>
  new Rejected({
    reason:
      'Project is not open. List folders with projects, then open the absolute path first.',
  });

/** Use only the target session's public records. No database or file contents are opened here. */
const readExecutions = Effect.fn('coordinate.readExecutions')(function* (
  session: Session,
  input: typeof ProjectExecutionsInput.Type,
) {
  const { project } = input;
  const view = session.view.current();
  const page = <T>(rows: readonly T[]) => {
    const offset = 'offset' in input ? (input.offset ?? 0) : 0;
    const end = offset + ('limit' in input ? (input.limit ?? 20) : 20);
    return {
      rows: rows.slice(offset, end),
      total: rows.length,
      next: end < rows.length ? end : null,
    };
  };
  if (input.action === 'list') {
    const { rows, ...paging } = page(
      [...HashMap.values(view.runs)].sort(recentFirst),
    );
    return {
      project,
      ...paging,
      runs: rows.map((run) => ({
        ...summary(run),
        kind: run.identity.kind,
        parent: run.parentId,
        model: run.model,
      })),
    };
  }
  const { task } = input;
  if (!runViewOf(view, task))
    return yield* new Rejected({
      reason: 'Choose a task in the selected project.',
    });
  const records = session.records(task);
  if (input.action === 'report') {
    const full = yield* records.readReport;
    const report = full === null ? null : headExcerpt(full, 12000);
    return { project, task, report, truncated: report !== full };
  }
  if (input.action === 'files') {
    const { rows, ...paging } = page(yield* records.readWorkspaceFiles);
    return { project, task, ...paging, files: rows };
  }
  const { rows, ...paging } = page(
    (yield* records.readConversation).filter(
      (node) => node.kind !== 'thinking',
    ),
  );
  return {
    project,
    task,
    ...paging,
    messages: rows.map((node) => {
      const { role, content } = formatConversationMessage(node, {
        markToolCalls: true,
      });
      const excerpt = headExcerpt(content, 2000);
      return { role, content: excerpt, truncated: excerpt !== content };
    }),
  };
});

/** Serve the tool where the open sessions live. The list is read again after
 * confirmation because a project may close while the user is deciding. */
export const coordinateProjects = Effect.fn('coordinateProjects')(function* <R>(
  source: Session,
  host: {
    sessions(): readonly Session[];
    active(): string | undefined;
    recent(): readonly string[];
    remembered: Effect.Effect<readonly string[], Error>;
    open(root: string, show: boolean): Effect.Effect<void, Error, R>;
    close(
      root: string,
      session: Session,
      check: () => boolean,
    ): Effect.Effect<void, Error>;
  },
  confirm: Dialogs['confirm'],
  { runId, input }: typeof CoordinateRequestSchema.Type,
) {
  const caller = runViewOf(source.view.current(), runId);
  // The launch record keeps a child's origin after its parent leaves the view.
  if (
    caller?.holder !== 'here' ||
    caller.identity.kind !== 'agent' ||
    caller.launch !== null
  )
    return yield* new Rejected({
      reason:
        'Only top-level chats in the Coordinator project can direct other projects.',
    });

  const { sessions } = host;
  const stillHere = () =>
    sessions().includes(source) &&
    runViewOf(source.view.current(), runId)?.holder === 'here';
  const find = (root: string) =>
    sessions().find((s) => s !== source && s.roots.workspace === root);
  if (input.action === 'executions') {
    const target = find(input.request.project);
    if (!target) return yield* notOpen();
    return yield* readExecutions(target, input.request);
  }
  const declined = {
    status: 'declined' as const,
    message: 'Cancelled. Do not retry without a new user request.',
  };
  if (input.action === 'projects') {
    const { request } = input;
    if (request.action === 'list') {
      const other = (path: string) => path !== source.roots.workspace;
      const remembered = yield* host.remembered;
      return {
        open: sessions()
          .flatMap(({ roots }) => roots.workspace ?? [])
          .filter(other),
        active: host.active() ?? null,
        remembered: remembered.filter(other),
        recent: host.recent().filter(other),
      };
    }
    if (request.action === 'close') {
      const { project } = request;
      const session = find(project);
      if (!session) return yield* notOpen();
      const safe = () => {
        if (!stillHere() || find(project) !== session) return false;
        const { runs, requests } = session.view.current();
        return (
          requests.length === 0 &&
          ![...HashMap.values(runs)].some(
            (run) =>
              run.approval !== 'none' ||
              run.queuedFollowUps.length > 0 ||
              (run.holder === 'here' && run.position !== 'waiting'),
          )
        );
      };
      if (!safe())
        return yield* new Rejected({
          reason:
            'Wait for running tasks, queued messages and pending requests before closing this project.',
        });
      if (
        !(yield* confirm({
          message: 'Close this project in TeXRA?',
          detail: project,
          action: 'Close project',
        }))
      )
        return declined;
      yield* host.close(project, session, safe);
      if (find(project))
        return yield* new Rejected({
          reason: 'The project is still open. Check projects again.',
        });
      return { project, status: 'closed' as const };
    }
    const path = yield* Path.Path;
    if (!path.isAbsolute(request.project))
      return yield* new Rejected({
        reason: 'Supply an absolute project folder path.',
      });
    const fs = yield* FileSystem.FileSystem;
    const project = yield* fs.realPath(request.project);
    if (project === source.roots.workspace)
      return yield* new Rejected({
        reason: 'Choose a project other than Coordinator.',
      });
    const show = request.action === 'show';
    const ready = () =>
      sessions().some(({ roots }) => roots.workspace === project) &&
      (!show || host.active() === project);
    const result = { project, status: show ? 'shown' : 'open' } as const;
    if (ready()) return result;
    if ((yield* fs.stat(project)).type !== 'Directory')
      return yield* new Rejected({
        reason: 'Choose an existing project folder.',
      });
    const confirmed = yield* confirm({
      message: show
        ? 'Open and switch to this project?'
        : 'Add this folder to Projects?',
      detail: project,
      action: show ? 'Show project' : 'Open project',
    });
    if (!confirmed) return declined;
    if (
      (yield* fs.realPath(project)) !== project ||
      (yield* fs.stat(project)).type !== 'Directory' ||
      !stillHere()
    )
      return yield* new Rejected({
        reason: 'The folder or Coordinator changed before confirmation.',
      });
    yield* host.open(project, show);
    if (!ready())
      return yield* new Rejected({
        reason: 'The project selection changed. Check projects again.',
      });
    return result;
  }
  if (input.action === 'list') {
    const open = sessions().flatMap((session) => {
      const project = session.roots.workspace;
      if (
        session === source ||
        !project ||
        (input.project != null && input.project !== project)
      )
        return [];
      return [{ project, session }];
    });
    if (input.project != null && !open.length) return yield* notOpen();
    return open.map(({ project, session }) => {
      const { runs } = session.view.current();
      // Keep active subtasks visible even outside the recent list.
      const tasks = [...HashMap.values(runs)]
        .filter((run) => run.ancestors.length === 0 || activeRun(run))
        .sort(recentFirst);
      return {
        project,
        total: tasks.length,
        tasks: tasks
          .filter((run, i) => input.project || i < 20 || activeRun(run))
          .map(summary),
      };
    });
  }
  const { project } = input;
  const session = find(project);
  if (!session) return yield* notOpen();
  const run =
    input.action !== 'start'
      ? runViewOf(session.view.current(), input.task)
      : undefined;
  if (input.action === 'result') {
    if (!run)
      return yield* new Rejected({
        reason: 'Choose a task in the selected project.',
      });
    const records = session.records(run.id);
    const end = run.outcome === null ? null : yield* records.readRunEnd;
    const reply = end?.output.response || (yield* records.readLatestReply);
    const excerpt = reply ? headExcerpt(reply, 12000) : null;
    return {
      project,
      task: run.id,
      status: runStatusLabel(runStatusKey(run)),
      reply: excerpt,
      truncated: !!reply && excerpt !== reply,
      files: end?.output.files ?? [],
    };
  }

  const { instruction } = input;
  if (!instruction.trim())
    return yield* new Rejected({ reason: 'Supply an instruction.' });
  if (input.action === 'send' && (!run || !acceptsFollowUp(run)))
    return yield* new Rejected({
      reason: 'This task does not accept messages.',
    });
  const confirmed = yield* confirm({
    message: run
      ? `Send a message to “${headExcerpt(run.title, 120)}”?`
      : `Start a task in ${projectName(project)}?`,
    detail: [project, run ? `Task ${run.id}` : caller.model, instruction].join(
      '\n\n',
    ),
    action: run ? 'Send message' : 'Start task',
  });
  if (!confirmed) return declined;
  if (!sessions().includes(session) || !stillHere())
    return yield* new Rejected({
      reason: 'The project or Coordinator closed before confirmation.',
    });
  if (!run) {
    const config = yield* decodeLaunchConfig({
      ...entryAgent(),
      model: caller.model,
      instruction,
      workingDirectory: project,
      inputFiles: [],
      contextFiles: [],
      mediaFiles: [],
    });
    const started = yield* session.start({ config, interactive: true });
    return { project, task: started.runId, status: 'started' };
  }
  const current = runViewOf(session.view.current(), run.id);
  if (!current || !acceptsFollowUp(current))
    return yield* new Rejected({
      reason: 'This task no longer accepts messages.',
    });
  const { status } = yield* session.request({
    kind: 'followUp.send',
    runId: run.id,
    text: instruction,
  });
  return { project, task: run.id, status };
});
