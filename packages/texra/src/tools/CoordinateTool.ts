// Node imports
import { Buffer } from 'node:buffer';

// Third-party imports
import {
  Effect,
  Equal,
  FileSystem,
  Function,
  HashMap,
  Iterable,
  Path,
  Schema,
} from 'effect';
import {
  canonicalizeWorkspaceRoot,
  gitRepositoryName,
} from '@texra-ai/worldline/node';
import {
  acceptsFollowUp,
  earliestNoteDue,
  heldRuns,
  isChildRun,
  isPlainAgentIdentity,
  toErrorMessage,
  runViewOf,
  headExcerpt,
  Rejected,
  topRuns,
  type RunView,
  type SessionListing,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import type { Session } from '@texra-ai/worldline';
import {
  defineTool,
  formatRunStatus,
  runDisplayCategory,
  ToolContext,
  ToolError,
} from '@texra-ai/worldline/plugins';

// Local imports
import { SlackInput, SlackOutput, SlackText } from '@cloud/slack';
import { entryAgent } from '@texra/agent/entryAgent';
import { decodeLaunchConfig } from '@texra/controllers/session/launchConfig';
import type { BotReview } from '@texra/shared/session/botReview';
import { projectName } from '@texra/shared/session/hostSnapshot';
import { runSection } from '@ui/copy/runStatus';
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
  const { env, runId } = yield* ToolContext;
  const coordinate = (yield* EditorHost).at(env.roots.storage).coordinate;
  if (!coordinate)
    return yield* new ToolError(
      'Open Bot in TeXRA desktop to manage projects.',
    );
  const result = yield* coordinate({ input, runId }).pipe(
    Effect.mapError((error) => new ToolError(error.message)),
  );
  if (!Schema.is(returns)(result))
    return yield* new ToolError('Unexpected Bot response.');
  return {
    status: 'executed' as const,
    output: JSON.stringify(result),
    value: result,
  };
});

/** As with other Bot writes, the host reviews the exact operation. */
export const SlackTool = defineTool({
  name: 'slack',
  hostCapability: capability,
  requiresApproval: 'inBody',
  description:
    'Search Slack messages (search), find people (people) or channels (channels) by query. Read a channel or DM by ID with read. Use channel "current" for nearby messages and thread "current" for replies. Use latest to read before a timestamp, limit to bound results and cursor for more. For an earlier screenshot, use image with the file ID from history to see its contents. In a shared channel only read that channel. From TeXRA or a DM, send a separate message as the user to a channel ID or user ID, optionally in a thread. Resolve the recipient first. The user reviews the message before sending.',
  schema: SlackInput,
  returns: SlackText,
  execute: Effect.fn('slack.execute')(function* (
    request: typeof SlackInput.Type,
  ) {
    const result = yield* call({ action: 'slack', request }, SlackOutput);
    const { image, text, error } = result.value;
    if (error) return yield* new ToolError(text);
    return {
      status: result.status,
      output: text,
      value: { text, error },
      files:
        image && request.action === 'image'
          ? [
              {
                path:
                  request.file + '.' + image.mimeType.slice('image/'.length),
                mimeType: image.mimeType,
                bytes: Buffer.from(image.base64, 'base64'),
              },
            ]
          : undefined,
    };
  }),
});

export const ProjectsTool = defineTool({
  name: 'projects',
  hostCapability: capability,
  requiresApproval: 'inBody',
  description:
    'List open projects by folder and repository name, the active folder, remembered (next launch) and recent paths. Use an absolute folder path to open without switching, show to open and switch, or close to remove an idle project from the sidebar without deleting files or history. Changes require confirmation.',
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
    'Coordinate tasks in open TeXRA projects. List recent tasks and active subtasks (all tasks for a specified project). Use the exact project path and task ID for result (latest reply) or send (follow-up on the same thread if acceptsMessages). Start creates a new task. Both writes ask for confirmation. A queued message is not a reply. A task with noteDue continues by itself at that time (epoch milliseconds, as updated).',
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
// Pages share an order only while they read the same immutable run map.
const recentRuns = Function.memoize((runs: SessionListing['runs']) =>
  HashMap.toValues(runs).sort(recentFirst),
);
const projectTasks = Function.memoize((listing: SessionListing) => {
  // Only a locally held subtask can be active. A project with many finished
  // subtasks need only visit its top-level tasks and current holders.
  const children = [...heldRuns(listing)].filter(
    (run) => isChildRun(run) && activeRun(run),
  );
  const all =
    listing.order.length + children.length === HashMap.size(listing.runs)
      ? recentRuns(listing.runs)
      : topRuns(listing).concat(children).sort(recentFirst);
  return { all, recent: all.filter((run, i) => i < 20 || activeRun(run)) };
});
const summary = (run: RunView) => ({
  task: run.id,
  title: headExcerpt(run.title, 160),
  status: formatRunStatus(run),
  updated: run.lastTimestamp,
  acceptsMessages: acceptsFollowUp(run),
  noteDue: earliestNoteDue(run) ?? null,
});
const notOpen = () =>
  new Rejected({
    reason:
      'Project is not open. List folders with projects, then open the absolute path first.',
  });

/** Use only the target session's public records. No database or file contents are opened here. */
const readExecutions = Effect.fn('coordinate.readExecutions')(function* (
  session: Session,
  input:
    | typeof ProjectExecutionsInput.Type
    | Extract<typeof TaskInput.Type, { action: 'result' }>,
  run: RunView | undefined,
  historyId: string,
) {
  const { project } = input;
  const offset = 'offset' in input ? (input.offset ?? 0) : 0;
  const limit = 'limit' in input ? (input.limit ?? 20) : 20;
  const end = offset + limit;
  const paging = (total: number) => ({ total, next: end < total ? end : null });
  if (input.action === 'list') {
    const { runs } = session.view.current().listing;
    const total = HashMap.size(runs);
    const page = offset < total ? recentRuns(runs).slice(offset, end) : [];
    return {
      project,
      ...paging(total),
      runs: page.map((run) => ({
        ...summary(run),
        kind: runDisplayCategory(run),
        parent: run.parentId,
        model: run.model,
      })),
    };
  }
  const { task } = input;
  if (!run)
    return yield* new Rejected({
      reason: 'Choose a task in the selected project.',
    });
  const { records } = session;
  const selected = { runId: task, historyId, createdAt: run.createdAt };
  if (input.action === 'conversation') {
    const { total, messages } = yield* records.readMessages(selected, {
      offset,
      limit,
      characters: 2000,
    });
    return { project, task, ...paging(total), messages };
  }
  if (input.action === 'result') {
    const end =
      run.outcome === null ? null : yield* records.readRunEnd(selected);
    const reply =
      end?.output.response || (yield* records.readLatestReply(selected));
    const excerpt = reply ? headExcerpt(reply, 12000) : null;
    return {
      project,
      task,
      status: formatRunStatus(run),
      reply: excerpt,
      truncated: !!reply && excerpt !== reply,
      files: end?.output.files ?? [],
    };
  }
  if (input.action === 'report') {
    const full = yield* records.readReport(selected);
    const report = full === null ? null : headExcerpt(full, 12000);
    return { project, task, report, truncated: report !== full };
  }
  const rows = yield* records.readWorkspaceFiles(selected);
  return {
    project,
    task,
    ...paging(rows.length),
    files: rows.slice(offset, end),
  };
});

/** Serve the tool where the open sessions live. The list is read again after
 * confirmation because a project may close while the user is deciding. */
export const coordinateProjects = Effect.fn('coordinateProjects')(function* <
  R,
  S,
>(
  source: Session,
  host: {
    sessions(): readonly Session[];
    active(): string | undefined;
    recent(): readonly string[];
    remembered: Effect.Effect<readonly string[], Error>;
    slack(
      caller: RunView,
      view: SessionView,
      request: typeof SlackInput.Type,
    ): Effect.Effect<typeof SlackOutput.Type, Error, S>;
    review(
      caller: RunView,
      view: SessionView,
      review: BotReview,
    ): Effect.Effect<boolean, Error, S>;
    open(root: string, show: boolean): Effect.Effect<void, Error, R>;
    close(
      root: string,
      session: Session,
      check: () => boolean,
    ): Effect.Effect<void, Error>;
  },
  { runId, input }: typeof CoordinateRequestSchema.Type,
) {
  const { sessions } = host;
  const sourceId = source.view.current().historyId;
  const bot = () => {
    if (!sessions().includes(source)) return;
    const view = source.view.current();
    if (!sourceId || sourceId !== view.historyId) return;
    const run = runViewOf(view.listing, runId);
    // Launch keeps the child's origin even if its parent is no longer listed.
    return run?.holder === 'here' &&
      !run.controlledElsewhere &&
      isPlainAgentIdentity(run.identity) &&
      !run.program &&
      run.launch === null
      ? run
      : undefined;
  };
  const caller = bot();
  if (!caller || !sourceId)
    return yield* new Rejected({
      reason:
        'Only top-level Bot chats controlled by this window can use Bot tools.',
    });

  if (input.action === 'slack')
    return yield* host.slack(caller, source.view.current(), input.request);

  const confirm = (review: BotReview) =>
    host.review(caller, source.view.current(), review);
  // A run ID may be reused after deletion. A confirmation belongs to the
  // specific chat that asked, and a message to the task that was shown.
  const stillHere = () => bot()?.createdAt === caller.createdAt;
  const changed = () =>
    new Rejected({
      reason: 'The project or Bot changed during the request.',
    });
  const find = (root: string) =>
    sessions().find((s) => s !== source && s.roots.workspace === root);
  const declined = {
    status: 'declined' as const,
    message: 'Cancelled. Do not retry without a new user request.',
  };
  if (input.action === 'projects') {
    const { request } = input;
    if (request.action === 'list') {
      const other = (path: string) => path !== source.roots.workspace;
      const remembered = yield* host.remembered;
      const open = yield* Effect.forEach(
        sessions()
          .flatMap(({ roots }) => roots.workspace ?? [])
          .filter(other),
        (project) =>
          gitRepositoryName(project).pipe(
            Effect.map((repository) => ({ project, repository })),
          ),
        { concurrency: 4 },
      );
      if (!stillHere()) return yield* changed();
      return {
        open,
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
        const view = session.view.current().listing;
        if (view.requests.length) return false;
        // A holder can appear before run.start. Only holders known to be
        // between turns with no outstanding question are safe to close.
        for (const [id, asking] of view.local)
          if (asking || runViewOf(view, id)?.position !== 'waiting')
            return false;
        return !Iterable.some(
          HashMap.values(view.runs),
          (run) => run.queuedFollowUps.length > 0,
        );
      };
      if (!safe())
        return yield* new Rejected({
          reason:
            'Wait for running tasks, queued messages and pending requests before closing this project.',
        });
      if (
        !(yield* confirm({
          kind: 'close',
          project,
          name: projectName(project),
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
    const folder = Effect.fnUntraced(function* (input: string) {
      // Use the registry's spelling, including mapped drives on Windows.
      const project = yield* Effect.try({
        try: () => canonicalizeWorkspaceRoot(input),
        catch: (cause) => new Rejected({ reason: toErrorMessage(cause) }),
      });
      const { type, dev, ino } = yield* fs.stat(project);
      if (type !== 'Directory')
        return yield* new Rejected({
          reason: 'Choose an existing project folder.',
        });
      return { project, dev, ino };
    });
    const target = yield* folder(request.project);
    if (!stillHere()) return yield* changed();
    const { project } = target;
    if (project === source.roots.workspace)
      return yield* new Rejected({
        reason: 'Choose a project other than Bot.',
      });
    const show = request.action === 'show';
    const ready = () =>
      sessions().some(({ roots }) => roots.workspace === project) &&
      (!show || host.active() === project);
    const result = { project, status: show ? 'shown' : 'open' } as const;
    if (ready()) return result;
    const confirmed = yield* confirm({
      kind: show ? 'show' : 'open',
      project,
      name: projectName(project),
    });
    if (!confirmed) return declined;
    if (!Equal.equals(yield* folder(project), target) || !stillHere())
      return yield* new Rejected({
        reason: 'The folder or Bot changed before confirmation.',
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
      const { all, recent } = projectTasks(session.view.current().listing);
      return {
        project,
        total: all.length,
        tasks: (input.project ? all : recent).map(summary),
      };
    });
  }
  const action = input.action === 'executions' ? input.request : input;
  const { project } = action;
  const session = find(project);
  if (!session) return yield* notOpen();
  const { historyId, listing } = session.view.current();
  if (!historyId) return yield* changed();
  const run = 'task' in action ? runViewOf(listing, action.task) : undefined;
  // A read from a service and a confirmation can both outlive a session.
  const current = Effect.gen(function* () {
    if (!stillHere() || find(project) !== session) return yield* changed();
    const currentView = session.view.current();
    if (historyId !== currentView.historyId) return yield* changed();
    if (!run) return;
    const latest = runViewOf(currentView.listing, run.id);
    if (latest?.createdAt !== run.createdAt)
      return yield* new Rejected({
        reason: 'The selected task changed during the request.',
      });
    return latest;
  });
  if (action.action !== 'start' && action.action !== 'send')
    return yield* readExecutions(session, action, run, historyId).pipe(
      Effect.tap(current),
    );

  const { instruction } = action;
  if (!instruction.trim())
    return yield* new Rejected({ reason: 'Supply an instruction.' });
  if (action.action === 'send' && (!run || !acceptsFollowUp(run)))
    return yield* new Rejected({
      reason: 'This task does not accept messages.',
    });
  const destination = { project, name: projectName(project), instruction };
  const confirmed = yield* confirm(
    run
      ? { ...destination, kind: 'send', title: run.title, task: run.id }
      : {
          ...destination,
          kind: 'start',
          model: caller.modelLabel ?? caller.model,
        },
  );
  if (!confirmed) return declined;
  const target = yield* current;
  if (!target) {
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
  if (!acceptsFollowUp(target))
    return yield* new Rejected({
      reason: 'This task no longer accepts messages.',
    });
  const { status } = yield* session.request({
    kind: 'followUp.send',
    runId: target.id,
    target: { historyId, createdAt: target.createdAt },
    text: instruction,
  });
  return { project, task: target.id, status };
});
