import { Effect } from 'effect';
import { formatConversationMessage } from '@texra-ai/worldline/host';
import {
  acceptsFollowUp,
  headExcerpt,
  Rejected,
  type RunView,
} from '@texra-ai/worldline/schemas';

import { entryAgent, SETUP_AGENT_NAME } from '@texra/agent/entryAgent';
import { decodeLaunchConfig } from '@texra/controllers/session/launchConfig';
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
  const caller = view.runs.get(runId);
  if (
    !source.display.coordinator ||
    !view.order.includes(runId) ||
    caller?.identity.kind !== 'agent' ||
    caller.identity.agent === SETUP_AGENT_NAME
  )
    return yield* new Rejected({
      reason:
        'Only top-level chats in the Coordinator project can direct other projects.',
    });

  const open = projects
    .list()
    .filter((p) => p !== source && p.roots.workspace !== undefined);
  const { action, project, task, instruction } = input;
  if (action === 'list') {
    return JSON.stringify(
      open
        .filter((p) => !project || p.roots.workspace === project)
        .map((p) => {
          const { runs, order } = p.session.view.current();
          const topLevel = new Set(order);
          // Keep active subtasks visible even outside the recent list.
          const active = (run: RunView) => {
            const section = runSection(run);
            return section === 'running' || section === 'waiting';
          };
          const tasks = [...runs.values()]
            .filter((run) => topLevel.has(run.id) || active(run))
            .sort((a, b) => b.lastTimestamp - a.lastTimestamp);
          return {
            project: p.roots.workspace,
            total: tasks.length,
            tasks: tasks
              .filter((run, i) => project || i < 20 || active(run))
              .map((run) => ({
                task: run.id,
                title: headExcerpt(run.title, 160),
                status: runStatusLabel(runStatusKey(run)),
                updated: run.lastTimestamp,
                acceptsMessages: acceptsFollowUp(run),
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
  if (run && !acceptsFollowUp(run))
    return yield* new Rejected({
      reason: 'This task does not accept messages.',
    });
  const confirmed = yield* window.dialogs.confirm({
    message: run
      ? `Send a message to “${headExcerpt(run.title, 120)}”?`
      : `Start a task in ${target.display.name}?`,
    detail: [
      target.roots.workspace,
      run ? `Task ${run.id}` : caller.model,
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
      model: caller.model,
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
