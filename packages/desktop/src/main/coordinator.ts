import { Effect } from 'effect';
import { formatConversationMessage } from '@texra-ai/worldline/host';
import { headExcerpt, Rejected } from '@texra-ai/worldline/schemas';

import { entryAgent } from '@texra/agent/entryAgent';
import { decodeLaunchConfig } from '@texra/controllers/session/launchConfig';
import { coordinatorChat } from '@texra/shared/session/hostSnapshot';
import { runStatusKey, runSection } from '@texra/shared/session/runStatusKey';
import type { CoordinateRequestSchema } from '@texra/tools/editorHost';
import { runStatusLabel } from '@ui/copy/runStatus';
import type { DesktopWindowHost } from './desktopWindowHost.js';
import type {
  DesktopProject,
  DesktopProjectRegistry,
} from './desktopProjects.js';

/** Resolve targets against the window's live sessions only. Each receiving
 * session owns its model access, permissions, history and follow-up queue. */
export const coordinate = Effect.fn('desktop.coordinate')(function* (
  window: DesktopWindowHost,
  source: DesktopProject,
  projects: DesktopProjectRegistry,
  { runId, input }: typeof CoordinateRequestSchema.Type,
) {
  const view = source.session.view.current();
  if (!source.display.coordinator || runId !== coordinatorChat(view))
    return yield* new Rejected({
      reason: 'Only the Coordinator chat can direct other projects.',
    });

  const open = projects
    .list()
    .filter((p) => !p.display.coordinator && p.roots.workspace !== undefined);
  const { action, project, task, instruction } = input;
  if (action === 'list') {
    return JSON.stringify(
      open
        .filter((p) => !project || p.roots.workspace === project)
        .map((p) => {
          const { runs, order } = p.session.view.current();
          // Include active descendants even when their parent is outside the
          // recent list. Requesting a particular project lists its full history.
          const visible = new Set(order);
          const active = new Set(
            [...runs.values()]
              .filter((run) => ['running', 'waiting'].includes(runSection(run)))
              .map((run) => run.id),
          );
          const tasks = [...runs.values()]
            .filter((run) => visible.has(run.id) || active.has(run.id))
            .sort((a, b) => b.lastTimestamp - a.lastTimestamp);
          return {
            project: p.roots.workspace,
            total: tasks.length,
            tasks: tasks
              .filter((run, i) => project || i < 20 || active.has(run.id))
              .map((run) => ({
                task: run.id,
                title: headExcerpt(run.title, 160),
                status: runStatusLabel(runStatusKey(run)),
                updated: run.lastTimestamp,
                acceptsMessages: run.takesFollowUps,
              })),
          };
        }),
    );
  }
  const target = open.find((p) => p.roots.workspace === project);
  if (!target)
    return yield* new Rejected({
      reason: 'Choose a project that is still open.',
    });
  const session = target.session;
  const run =
    action !== 'start' && task
      ? session.view.current().runs.get(task)
      : undefined;
  if (action !== 'start' && !run)
    return yield* new Rejected({
      reason: 'Choose a task in the selected project.',
    });

  if (action === 'result' && run) {
    let reply = run.output?.response;
    if (!reply) {
      const conversation = yield* session.records(run.id).readConversation;
      for (const node of conversation.toReversed()) {
        const { role, content } = formatConversationMessage(node, {
          markToolCalls: false,
        });
        if (role === 'assistant' && content.trim()) {
          reply = content;
          break;
        }
      }
    }
    const excerpt = reply ? headExcerpt(reply, 12000) : null;
    return JSON.stringify({
      task: run.id,
      status: runStatusLabel(runStatusKey(run)),
      reply: excerpt,
      truncated: !!reply && excerpt !== reply,
      files: run.output?.files,
    });
  }

  if (!instruction?.trim())
    return yield* new Rejected({ reason: 'Supply an instruction.' });
  if (action === 'send' && !run?.takesFollowUps)
    return yield* new Rejected({
      reason: 'This task does not accept messages.',
    });
  const confirmed = yield* window.dialogs.confirm({
    message: run
      ? `Send a message to “${headExcerpt(run.title, 120)}”?`
      : `Start a task in ${target.display.name}?`,
    detail: [
      target.roots.workspace,
      run ? `Task ${run.id}` : view.runs.get(runId)?.model,
      instruction,
    ].join('\n\n'),
    action: run ? 'Send message' : 'Start task',
  });
  if (!confirmed)
    return 'The instruction was not sent. Do not retry without a new user request.';
  if (
    !projects.list().includes(target) ||
    source.session.view.current().runs.get(runId)?.holder !== 'here'
  )
    return yield* new Rejected({
      reason: 'The project or Coordinator closed before confirmation.',
    });
  if (!run) {
    const config = yield* decodeLaunchConfig({
      ...entryAgent(),
      model: view.runs.get(runId)?.model,
      instruction,
      workingDirectory: target.roots.workspace,
      inputFiles: [],
      contextFiles: [],
      mediaFiles: [],
    });
    const started = yield* session.start({ config, interactive: true });
    return JSON.stringify({ task: started.runId, status: 'started' });
  }
  const { status } = yield* session.request({
    kind: 'followUp.send',
    runId: run.id,
    text: instruction,
  });
  return JSON.stringify({ task: run.id, status });
});
