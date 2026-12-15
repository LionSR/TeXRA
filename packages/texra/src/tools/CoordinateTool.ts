// Third-party imports
import { Effect, HashMap } from 'effect';
import { formatConversationMessage } from '@texra-ai/worldline/host';
import {
  acceptsFollowUp,
  runViewOf,
  runStatusKey,
  headExcerpt,
  Rejected,
  type RunView,
} from '@texra-ai/worldline/schemas';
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
  CoordinateResultSchema,
  EditorHost,
  type EditorCapability,
} from './editorHost';

/** The desktop offers this tool only in its Coordinator project. */
export const CoordinateTool = defineTool({
  name: 'coordinate',
  hostCapability: 'coordinate' satisfies EditorCapability,
  requiresApproval: 'inBody',
  description:
    'Work in other open TeXRA projects. List returns recent tasks and active subtasks (all tasks for a specified project). Use the exact project path and task ID for result (latest assistant reply) or send (follow-up). Start creates a task. Both writes ask for confirmation.',
  returns: CoordinateResultSchema,
  schema: CoordinateRequestSchema.fields.input,
  execute: Effect.fn('CoordinateTool.call')(function* (
    input: typeof CoordinateRequestSchema.fields.input.Type,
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
    return {
      status: 'executed' as const,
      output: JSON.stringify(result),
      value: result,
    };
  }),
});

/** Serve the tool where the open sessions live. The list is read again after
 * confirmation because a project may close while the user is deciding. */
export const coordinateProjects = Effect.fn('coordinateProjects')(function* (
  source: Session,
  sessions: () => readonly Session[],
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
  if (input.action === 'list') {
    return open.map(({ project, session }) => {
      const { runs } = session.view.current();
      // Keep active subtasks visible even outside the recent list.
      const active = (run: RunView) => {
        const section = runSection(run);
        return section === 'running' || section === 'waiting';
      };
      const tasks = [...HashMap.values(runs)]
        .filter((run) => run.ancestors.length === 0 || active(run))
        .sort(
          (a, b) =>
            b.lastTimestamp - a.lastTimestamp || a.createdAt - b.createdAt,
        );
      return {
        project,
        total: tasks.length,
        tasks: tasks
          .filter((run, i) => input.project || i < 20 || active(run))
          .map((run) => ({
            task: run.id,
            title: headExcerpt(run.title, 160),
            status: runStatusLabel(runStatusKey(run)),
            updated: run.lastTimestamp,
            acceptsMessages: acceptsFollowUp(run),
          })),
      };
    });
  }
  const { project } = input;
  const session = open[0]?.session;
  if (!session)
    return yield* new Rejected({
      reason: 'Choose a project that is still open.',
    });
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
    let reply = end?.output.response;
    if (!reply) {
      const conversation = yield* records.readConversation;
      for (let i = conversation.length - 1; i >= 0; i--) {
        const { role, content } = formatConversationMessage(conversation[i], {
          markToolCalls: false,
        });
        if (role === 'assistant' && content.trim()) {
          reply = content;
          break;
        }
      }
    }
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
  if (!confirmed)
    return {
      status: 'declined' as const,
      message:
        'The instruction was not sent. Do not retry without a new user request.',
    };
  if (
    !sessions().includes(session) ||
    runViewOf(source.view.current(), runId)?.holder !== 'here'
  )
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
  const { status } = yield* session.request({
    kind: 'followUp.send',
    runId: run.id,
    text: instruction,
  });
  return { project, task: run.id, status };
});
