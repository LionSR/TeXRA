// Third-party imports
import {
  Clock,
  Effect,
  Equal,
  FileSystem,
  Function,
  HashMap,
  Iterable,
  Option,
  Result,
  Schema,
  Stream,
  Struct,
  Path,
} from 'effect';
import { multiAgent } from '@texra-ai/worldline/builtins';
import { programLaunch, ToolAvailability } from '@texra-ai/worldline/host';
import {
  canonicalizeWorkspaceRoot,
  isStrictlyWithin,
} from '@texra-ai/worldline/node';
import {
  acceptsFollowUp,
  atRest,
  continuesAt,
  heldRuns,
  isChildRun,
  isHeld,
  isInterrupted,
  isLive,
  outcomeOf,
  toErrorMessage,
  runViewOf,
  selectedRunOf,
  runEndErrorMessage,
  headExcerpt,
  Rejected,
  SelectedRunSchema,
  topRuns,
  unattendedWork,
  type RunView,
  type SessionListing,
  type SessionView,
} from '@texra-ai/worldline/schemas';
import type { Session } from '@texra-ai/worldline';
import {
  GlobalValues,
  logFailure,
  ToolCatalog,
  ToolRegistry,
  formatRunStatus,
  runDisplayCategory,
  type ValueFamily,
} from '@texra-ai/worldline/plugins';

// Local imports
import { SlackInput, SlackOutput } from '@cloud/slack';
import {
  codingAgent,
  runCodingAgent,
} from '@texra/tools/agentCli/externalAgents';
import { entryAgent } from '@texra/agent/entryAgent';
import { decodeLaunchConfig } from '@texra/controllers/session/launchConfig';
import type { BotReview } from '@texra/shared/session/botReview';
import { projectName } from '@texra/shared/session/hostSnapshot';
import {
  Bot,
  type CoordinateRequestSchema,
  type ProjectExecutionsInput,
  type TaskInput,
} from '@texra/tools/CoordinateTool';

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
    (run) => isChildRun(run) && isLive(run),
  );
  const all =
    listing.order.length + children.length === HashMap.size(listing.runs)
      ? recentRuns(listing.runs)
      : topRuns(listing).concat(children).sort(recentFirst);
  return { all, recent: all.filter((run, i) => i < 20 || isLive(run)) };
});
const summary = (run: RunView) => ({
  task: run.id,
  title: headExcerpt(run.title, 160),
  status: formatRunStatus(run),
  updated: run.lastTimestamp,
  acceptsMessages: acceptsFollowUp(run),
  continuesAt: continuesAt(run) ?? null,
});
const notOpen = () =>
  new Rejected({
    reason:
      'Project is not open. List folders with projects, then open the absolute path first.',
  });

// An external agent activates once per message. A native agent can
// answer several turns in one activation.
const sameTurn = (a: RunView, b: RunView) =>
  a.createdAt === b.createdAt &&
  a.activation === b.activation &&
  a.turn === b.turn;

/** The same bounded result for an explicit lookup and the automatic reply. */
const taskResult = Effect.fn('coordinate.taskResult')(function* (
  { records, view }: Session,
  project: string,
  run: RunView,
  historyId: string,
) {
  const task = run.id;
  const selected = { runId: task, historyId, createdAt: run.createdAt };
  const end =
    run.standing.kind !== 'ended' ? null : yield* records.readRunEnd(selected);
  const reply = end
    ? end.error
      ? runEndErrorMessage(end.error)
      : end.output.response
    : yield* records.readLatestReply(selected);
  // The records service reads the latest reply. It may have advanced
  // while we were awaiting the read. Never label a new turn as the old one.
  const latest = view.current();
  const current = runViewOf(latest.listing, task);
  if (
    latest.historyId !== historyId ||
    !current ||
    !sameTurn(current, run) ||
    outcomeOf(current) !== outcomeOf(run) ||
    (run.standing.kind === 'ended' && !end)
  )
    return yield* new Rejected({
      reason:
        'The task changed while reading its reply. Check its latest result.',
    });
  const excerpt = reply ? headExcerpt(reply, 12000) : null;
  return {
    project,
    task,
    status: formatRunStatus(run),
    reply: excerpt,
    truncated: !!reply && excerpt !== reply,
    files: end?.output.files ?? [],
  };
});

/** The disabled plugins, or a rejection while Bot's own plugin or the one that
 *  runs its coding agent is among them. */
const botPlugins = Effect.fn('coordinate.botPlugins')(function* (
  agent: string | undefined,
) {
  const off = yield* (yield* ToolCatalog).disabled;
  const owner = agent && codingAgent(agent)?.id;
  if (off.has(Bot.id) || (owner && off.has(owner)))
    return yield* new Rejected({
      reason: 'The Bot or agent plugin was turned off.',
    });
  return off;
});

/** The result that the chat `bot` waits for, of `task` in the project folder
 *  `project`. Two messages to one task are two entries. */
const PendingReport = Schema.Struct({
  id: Schema.NonEmptyString,
  bot: SelectedRunSchema,
  project: Schema.NonEmptyString,
  task: SelectedRunSchema,
});
type PendingReport = typeof PendingReport.Type;
/** One row per Bot project, by its history's id. A task goes on in the
 *  service after the window that started it closes, so what its Bot still
 *  waits for is stored until it is delivered. */
const PENDING_REPORTS: ValueFamily<readonly PendingReport[]> = Object.freeze({
  name: 'bot-reports',
  schema: Schema.Array(PendingReport),
});
const changePending = Effect.fn('coordinate.changePending')(function* (
  historyId: string,
  change: (pending: readonly PendingReport[]) => readonly PendingReport[],
) {
  yield* (yield* GlobalValues).modify(
    PENDING_REPORTS,
    [historyId],
    ({ [historyId]: pending = [] }) => {
      const next = change(pending);
      return Result.succeed([
        undefined,
        { [historyId]: next.length ? next : undefined },
      ] as const);
    },
  );
});

/**
 * Tell the Bot chats of `source` what became of the tasks they started or
 * wrote to, for as long as the window serves them. A report is delivered once
 * its task rests with the message read: a running task can read a message in
 * the turn it is on, so no turn number says which reply answers it. One whose
 * project is closed waits for the project to open. Delivering the same turn
 * twice, from two windows or after a restart, tells the chat once.
 */
export const followTaskReports = Effect.fn('coordinate.followTaskReports')(
  function* (
    source: Session,
    host: {
      sessions(): readonly Session[];
      /** Emits when a project opens. */
      readonly opened: Stream.Stream<unknown>;
    },
  ) {
    const values = yield* GlobalValues;
    // A service project may still be receiving its first listing.
    const loaded = yield* Stream.runHead(source.view.changes);
    const historyId = Option.getOrUndefined(loaded)?.historyId;
    if (!historyId) return;
    const deliver = Effect.fn('coordinate.deliverReport')(function* ({
      id,
      bot,
      project,
      task,
    }: PendingReport) {
      const recipient = () => selectedRunOf(source.view.current(), bot);
      const done = changePending(historyId, (pending) =>
        pending.filter((report) => report.id !== id),
      );
      if (!recipient()) return yield* done;
      const session = host
        .sessions()
        .find(({ roots }) => roots.workspace === project);
      if (!session) return;
      // The stream also ends when the project closes, which leaves the
      // report for its next open.
      yield* session.view.listingsFor([task.runId]).pipe(
        Stream.runForEachWhile(
          Effect.fnUntraced(function* () {
            const worker = selectedRunOf(session.view.current(), task);
            if (worker && !atRest(worker)) return true;
            if (worker) {
              const result = yield* taskResult(
                session,
                project,
                worker,
                task.historyId,
              ).pipe(Effect.catchTag('Rejected', () => Effect.undefined));
              // A task that goes on while its reply is read answers when it
              // next rests.
              if (!result) return true;
              const chat = recipient();
              // Another client serves the chat now: the report stays stored.
              if (chat?.controlledElsewhere) return false;
              if (chat && outcomeOf(chat) !== 'cancelled') {
                yield* botPlugins(runCodingAgent(chat.identity));
                yield* source.request({
                  kind: 'followUp.report',
                  runId: bot.runId,
                  target: Struct.pick(bot, ['historyId', 'createdAt']),
                  sender: {
                    ...task,
                    workspace: project,
                    ...Struct.pick(worker, [
                      'label',
                      'activation',
                      'turn',
                      'standing',
                    ]),
                  },
                  output: { response: result.reply ?? '', files: result.files },
                });
              }
            }
            yield* done;
            return false;
          }),
        ),
      );
    });
    yield* Stream.merge(
      values.changes(PENDING_REPORTS, [historyId]),
      host.opened,
    ).pipe(
      Stream.switchMap(() =>
        Stream.fromEffectDrain(
          values.get(PENDING_REPORTS, historyId).pipe(
            Effect.flatMap((pending = []) =>
              Effect.forEach(
                pending,
                (report) =>
                  deliver(report).pipe(
                    Effect.catchCause(
                      logFailure(
                        'Bot',
                        'Could not deliver a task result to the Bot',
                      ),
                    ),
                  ),
                { concurrency: 'unbounded', discard: true },
              ),
            ),
            Effect.catch(
              logFailure('Bot', 'Could not read the task results Bot expects'),
            ),
          ),
        ),
      ),
      Stream.runDrain,
    );
  },
);

/** Use only the target session's public records. No database or file contents are opened here. */
const readExecutions = Effect.fn('coordinate.readExecutions')(function* (
  session: Session,
  input: { readonly project: string } & (
    | Exclude<typeof ProjectExecutionsInput.Type, { action: 'status' | 'wait' }>
    | Extract<typeof TaskInput.Type, { action: 'result' }>
  ),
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
        model: run.modelLabel === null ? null : run.model,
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
  if (input.action === 'result')
    return yield* taskResult(session, project, run, historyId);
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
    readonly recent: Effect.Effect<readonly string[], Error>;
    remembered: Effect.Effect<readonly string[], Error>;
    slack(
      caller: RunView,
      view: SessionView,
      request: typeof SlackInput.Type,
    ): Effect.Effect<typeof SlackOutput.Type, Error, S>;
    open(root: string, show: boolean): Effect.Effect<void, Error, R>;
    /** Close `session`, the project at `root`, running `stillSafe` under
     *  the host's own lock first: it fails when the project or its tasks
     *  changed while the person was deciding. */
    close(
      root: string,
      session: Session,
      stillSafe: Effect.Effect<void, Rejected>,
    ): Effect.Effect<void, Error>;
  },
  confirm: (
    review: BotReview,
    caller: RunView,
    view: SessionView,
  ) => Effect.Effect<boolean, Error>,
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
    return run !== undefined &&
      isHeld(run) &&
      !run.controlledElsewhere &&
      run.identity.kind === 'agent' &&
      (!run.identity.tool || runCodingAgent(run.identity) !== undefined) &&
      !run.program &&
      run.launch === null
      ? run
      : undefined;
  };
  const caller = bot();
  if (!caller || !sourceId)
    return yield* new Rejected({
      reason:
        'Only top-level Bot chats controlled by this window can direct other projects.',
    });

  // A run ID may be reused after deletion. A confirmation belongs to the
  // specific chat that asked, and a message to the task that was shown.
  const stillHere = () => bot()?.createdAt === caller.createdAt;
  const changed = () =>
    new Rejected({
      reason: 'The project or Bot changed during the request.',
    });
  const setup = yield* source.records.readSetup({
    runId,
    historyId: sourceId,
    createdAt: caller.createdAt,
  });
  if (!setup?.config || !Bot.declared(setup.config) || !stillHere())
    return yield* changed();
  const find = (root: string) =>
    sessions().find((s) => s !== source && s.roots.workspace === root);
  const declined = {
    status: 'declined' as const,
    message: 'Cancelled. Do not retry without a new user request.',
  };
  const local = source.roots.workspace;
  if (!local) return yield* changed();
  const agent = runCodingAgent(caller.identity);
  const acting = agent ?? 'texra';
  const plugins = yield* ToolRegistry;
  const enabled = Effect.fnUntraced(function* (project: string) {
    const off = yield* botPlugins(agent);
    const missing = yield* ToolAvailability.missing(project);
    if (off.has(multiAgent.id)) {
      if (input.request.action === 'start' || input.request.action === 'send')
        return yield* new Rejected({
          reason: 'Enable the multi-agent plugin to delegate tasks.',
        });
      return { agents: [], programs: [] };
    }
    const listed = [...plugins.entries.values()].filter(
      (plugin) =>
        !off.has(plugin.id) &&
        !plugins.natives.some((native) => native.plugin.id === plugin.id) &&
        !missing.has(plugin.id),
    );
    return {
      agents: [
        'texra',
        ...listed.flatMap((plugin) =>
          Object.keys(plugin.externalAgents ?? {}).filter(
            (name) => codingAgent(name)?.id === plugin.id,
          ),
        ),
      ],
      programs: [...plugins.programs].flatMap(
        ([name, { plugin, description }]) =>
          listed.some(({ id }) => id === plugin) ? [{ name, description }] : [],
      ),
    };
  });
  const selected = yield* enabled(local);
  const review = (request: Exclude<BotReview, { kind: 'slack' }>) =>
    confirm(request, caller, source.view.current()).pipe(
      Effect.tap((approved) =>
        approved ? enabled(request.project) : Effect.void,
      ),
    );
  if (input.tool === 'slack')
    return yield* host.slack(caller, source.view.current(), input.request);
  if (input.tool === 'projects') {
    const { request } = input;
    if (request.action === 'list') {
      const other = (path: string) => path !== source.roots.workspace;
      const { remembered, recent } = yield* Effect.all({
        remembered: host.remembered,
        recent: host.recent,
      });
      if (!stillHere()) return yield* changed();
      return {
        open: sessions()
          .flatMap(({ roots }) => roots.workspace ?? [])
          .filter(other),
        active: host.active() ?? null,
        remembered: remembered.filter(other),
        recent: recent.filter(other),
      };
    }
    if (request.action === 'close') {
      const { project } = request;
      const session = find(project);
      if (!session) return yield* notOpen();
      const safe = Effect.map(Clock.currentTimeMillis, (now) => {
        if (!stillHere() || find(project) !== session) return false;
        const view = session.view.current().listing;
        if (view.requests.length) return false;
        // A holder can appear before run.start. Only holders known to be
        // idle with no outstanding question are safe to close.
        for (const [id, asking] of view.local) {
          const run = runViewOf(view, id);
          if (asking || !run || unattendedWork(run, now) !== null) return false;
        }
        return !Iterable.some(
          HashMap.values(view.runs),
          (run) => run.queuedFollowUps.length > 0,
        );
      });
      if (!(yield* safe))
        return yield* new Rejected({
          reason:
            'Wait for running tasks, queued messages and pending requests before closing this project.',
        });
      if (
        !(yield* review({
          kind: 'close',
          project,
          name: projectName(project),
        }))
      )
        return declined;
      yield* host.close(
        project,
        session,
        Effect.flatMap(safe, (still) =>
          still
            ? Effect.void
            : Effect.fail(
                new Rejected({
                  reason: 'The project or its tasks changed before closure.',
                }),
              ),
        ),
      );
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
    const confirmed = yield* review({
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
  const { tool, request } = input;
  if (request.action === 'current')
    return {
      project: local,
      task: runId,
      agent: acting,
      model: caller.model,
      agents: selected.agents,
    };
  if (request.action === 'models') {
    const name = request.agent ?? acting;
    const plugin = codingAgent(name);
    if (!plugin || (name !== acting && !selected.agents.includes(name)))
      return yield* new Rejected({
        reason:
          'Choose an enabled coding agent. TeXRA models are listed in resources.',
      });
    const models = yield* plugin.listModels;
    if (!stillHere()) return yield* changed();
    return { agent: name, defaultModel: plugin.defaultModel, models };
  }
  const listHere = tool === 'session';
  if ((tool === 'coordinate' || listHere) && request.action === 'list') {
    const requested = listHere ? local : request.project;
    const open = sessions().flatMap((session) => {
      const project = session.roots.workspace;
      if (
        (session === source) !== listHere ||
        !project ||
        (requested != null && requested !== project)
      )
        return [];
      const { all, recent } = projectTasks(session.view.current().listing);
      return [
        {
          project,
          total: all.length,
          tasks: (requested ? all : recent).map(summary),
        },
      ];
    });
    if (requested != null && !open.length) return yield* notOpen();
    return open;
  }
  const project = ('project' in request ? request.project : null) ?? local;
  const action = { ...request, project };
  const session =
    project === local && tool !== 'coordinate' ? source : find(project);
  if (!session) return yield* notOpen();
  // A just-opened service project may still be receiving its first listing.
  const snapshot = yield* Stream.runHead(session.view.changes);
  if (Option.isNone(snapshot) || !stillHere()) return yield* changed();
  const { historyId, listing } = snapshot.value;
  if (!historyId) return yield* changed();
  const run = 'task' in action ? runViewOf(listing, action.task) : undefined;
  // A read from a service and a confirmation can both outlive a session.
  const current = Effect.gen(function* () {
    if (!stillHere() || (session !== source && find(project) !== session))
      return yield* changed();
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
  if (tool === 'program' && request.action === 'list') {
    const { programs } = yield* enabled(project);
    yield* current;
    return { project, programs };
  }
  if (action.action === 'status' || action.action === 'wait') {
    if (!run)
      return yield* new Rejected({
        reason: 'Choose a task in the selected project.',
      });
    if (action.action === 'wait' && session === source && run.id === runId)
      return yield* new Rejected({ reason: 'A task cannot wait for itself.' });
    const timedOut =
      action.action === 'wait' &&
      Option.isNone(
        yield* session.view.listingsFor([run.id]).pipe(
          Stream.filter((listing) => {
            const latest = runViewOf(listing, run.id);
            return (
              !latest ||
              latest.createdAt !== run.createdAt ||
              isInterrupted(latest) ||
              atRest(latest) ||
              latest.approval === 'own' ||
              latest.rollup.waiting > 0
            );
          }),
          Stream.runHead,
          Effect.timeoutOption((action.seconds ?? 20) * 1000),
        ),
      );
    const latest = yield* current;
    if (!latest) return yield* changed();
    const pendingRequests = session.view
      .current()
      .listing.requests.filter((r) => r.runId === latest.id).length;
    return { project, ...summary(latest), pendingRequests, timedOut };
  }
  if (action.action !== 'start' && action.action !== 'send')
    return yield* readExecutions(session, action, run, historyId).pipe(
      Effect.tap(current),
    );

  const { instruction } = action;
  const destination = { project, name: projectName(project), instruction };
  // A coding agent hears of the task's result in a later message, which
  // resumes its CLI thread. The result is data from another run, never a
  // user's instruction. The task is already on its way: failing the call here
  // would have the agent send it again.
  const expectReport = (task: RunView | undefined) =>
    agent && task
      ? changePending(sourceId, (pending) => [
          ...pending,
          {
            id: crypto.randomUUID(),
            bot: { runId, historyId: sourceId, createdAt: caller.createdAt },
            project,
            task: { runId: task.id, historyId, createdAt: task.createdAt },
          },
        ]).pipe(
          Effect.catch(
            logFailure('Bot', 'Bot will not be told the result of a task'),
          ),
        )
      : Effect.void;
  if (action.action === 'send') {
    if (
      !run ||
      !acceptsFollowUp(run) ||
      (session === source && run.id === runId)
    )
      return yield* new Rejected({
        reason: 'Choose another task that accepts messages.',
      });
    if (
      !(yield* review({
        ...destination,
        kind: 'send',
        title: run.title,
        task: run.id,
      }))
    )
      return declined;
    const target = yield* current;
    if (!target || !acceptsFollowUp(target))
      return yield* new Rejected({
        reason: 'This task no longer accepts messages.',
      });
    const { status } = yield* session.request({
      kind: 'followUp.send',
      runId: target.id,
      target: { historyId, createdAt: target.createdAt },
      text: instruction,
    });
    yield* expectReport(target);
    return { project, task: target.id, status };
  }

  const program = 'name' in action ? action : undefined;
  const choice =
    'agent' in action ? (action.agent ?? acting) : program ? 'texra' : acting;
  const externalAgent = choice === 'texra' ? undefined : choice;
  const model =
    action.model ??
    (choice === acting ? caller.model : codingAgent(choice)?.defaultModel);
  if (!model)
    return yield* new Rejected({
      reason: 'Select an enabled agent and a model it can run.',
    });
  const launch = Effect.gen(function* () {
    const { agents, programs } = yield* enabled(project);
    if (!agents.includes(choice))
      return yield* new Rejected({
        reason:
          'This agent is unavailable. Use session current to list agents.',
      });
    if (!program)
      return {
        ...(codingAgent(choice)?.launch(model).chat ?? entryAgent()),
        inputFiles: [],
        contextFiles: [],
        mediaFiles: [],
      };
    if (!programs.some(({ name }) => name === program.name))
      return yield* new Rejected({
        reason: 'Use program list to choose an enabled built-in program.',
      });
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const files = (paths: readonly string[] | null | undefined) =>
      Effect.forEach(
        paths ?? [],
        Effect.fnUntraced(function* (file) {
          const absolute = path.resolve(project, file);
          const invalid = new Rejected({
            reason: 'Choose files inside the selected project.',
          });
          if (path.isAbsolute(file) || !isStrictlyWithin(project, absolute))
            return yield* invalid;
          const resolved = yield* fs.realPath(absolute);
          if (
            !isStrictlyWithin(project, resolved) ||
            (yield* fs.stat(resolved)).type !== 'File'
          )
            return yield* invalid;
          return resolved;
        }),
      );
    return {
      ...(yield* programLaunch(program.name, {}, session.roots)),
      inputFiles: yield* files(program.inputFiles),
      contextFiles: yield* files(program.contextFiles),
      mediaFiles: yield* files(program.mediaFiles),
    };
  });
  const proposed = yield* launch;
  const confirmed = yield* review({
    ...destination,
    kind: 'start',
    agent: choice,
    model,
    ...(program && {
      program: {
        name: program.name,
        inputFiles: proposed.inputFiles,
        contextFiles: proposed.contextFiles,
        mediaFiles: proposed.mediaFiles,
      },
    }),
  });
  if (!confirmed) return declined;
  if (!Equal.equals(proposed, yield* launch)) return yield* changed();
  const config = yield* decodeLaunchConfig({
    ...proposed,
    model,
    instruction,
    workingDirectory: project,
  });
  yield* current;
  const started = yield* session.start({
    config,
    interactive: true,
    externalAgent,
  });
  yield* expectReport(runViewOf(session.view.current().listing, started.runId));
  return { project, task: started.runId, status: 'started' as const };
});
