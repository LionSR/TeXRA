/**
 * `executions send`: put a message on another run's input, the way a
 * terminal session types into another pane. The one verb for every
 * run-to-run message: an orchestrator's follow-up to its subagent, a
 * subagent's note to its orchestrator, a peer's message to a sibling. A
 * child's automatic report rides the same row (its run's end), so the
 * recipient reads every one of them the same way, at its next turn boundary.
 */

// Third-party imports
import { Context, Effect } from 'effect';

// Local imports
import { Inbox } from '@agent/followUp/Inbox';
import { openProject, projectOfRun } from '@agent/runtime/peerSessions';
import { requestApproval } from '@agent/runtime/requests';
import { projectName, SessionRoots } from '@platform/workspaceRoots';
import { ToolError, type RunId } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import { acceptsFollowUp, runViewOf } from '@shared/session/sessionView';
import { escapeAttr, escapeText } from '@shared/utils/xmlEscape';
import { executed } from '@tools/core/result';
import { ToolContext } from '@tools/core/ToolTypes';

/**
 * Send `message` from the calling run to run `target`, of this project or of
 * any other open one, which its id alone finds. Any run may message any run, whatever their
 * places in the supervision tree, and a message to a blocked or waiting run
 * wakes it, as it does one that ended. A run's message to a run its user
 * stopped is refused, and the sender is told: only the user's own message
 * continues that run. A person approves each message to another project: its
 * text enters that project's work, so no policy or grant of this run answers
 * for them.
 */
export const sendToRun = Effect.fn('ExecutionsTool.send')(function* (
  caller: RunId,
  target: RunId,
  message: string,
) {
  const { toolName } = yield* ToolContext;
  const views = yield* SessionViewAccess;
  const own = yield* views.latest;
  const label = runViewOf(own, caller)?.label ?? caller;
  const project = yield* projectOfRun(target);
  const across = project !== undefined;
  const { latest } = across
    ? Context.get(yield* openProject(project), SessionViewAccess)
    : yield* SessionViewAccess;
  const recipient = runViewOf(yield* latest, target);
  if (!recipient)
    return yield* new ToolError(
      `Run not found: ${target}. List the runs to choose one.`,
    );
  const home = projectName(yield* SessionRoots);
  if (!across && target === caller)
    return yield* new ToolError('A run cannot send a message to itself.');
  if (across) {
    if (home === undefined)
      return yield* new ToolError(
        'Open a project folder first: a reply is addressed to it.',
      );
    if (!acceptsFollowUp(recipient))
      return yield* new ToolError(
        `'${recipient.label}' (${target}) takes no messages.`,
      );
    const decision = yield* requestApproval(
      { runId: caller, hook: 'ask' },
      {
        kind: 'toolCall',
        data: {
          tool: toolName,
          input: {
            action: 'send',
            to: target,
            task: recipient.description ?? recipient.label,
            project,
            message,
          },
        },
      },
    );
    if (decision.action !== 'approve') {
      const why =
        decision.action === 'deny' ? decision.reason : decision.feedback;
      return yield* new ToolError(
        `The message was not sent${why ? `: ${why}` : ' because the user declined it.'}`,
      );
    }
  }
  const elsewhere =
    across && home !== undefined ? { project: home, label } : undefined;
  const submit = Effect.gen(function* () {
    const { historyId } = (yield* SessionViewAccess).reader;
    return yield* (yield* Inbox).submit(
      target,
      {
        text: [
          `<run-message from="${escapeAttr(caller)}" agent="${escapeAttr(label)}">`,
          escapeText(message),
          '</run-message>',
          `This is from another agent, not the user. Your final answer goes back to it.`,
        ].join('\n'),
        // The transcript links the sender by identity and truncates its own
        // preview. Preserve the whole message when the reader expands it.
        displayText: message,
        // Its answer goes back to this run alone, not to a later one that
        // took its id. Within the project the inbox reads the identity.
        from: {
          kind: 'run',
          runId: caller,
          uid: views.record(caller)?.start?.uid,
          elsewhere,
        },
      },
      { target: { historyId, createdAt: recipient.createdAt } },
    );
  });
  // The project may have closed or reopened while the person decided.
  const result = yield* across
    ? Effect.provide(submit, yield* openProject(project))
    : submit;
  const name = `'${recipient.label}' (${target})`;
  if (result.status === 'failed') {
    return yield* new ToolError(
      `${name} did not accept the message: ${result.message}`,
    );
  }
  const verb = result.status === 'sent' ? 'Sent' : 'Queued';
  return executed(
    `${verb} to ${name}. It reads the message before its next model request, or at its next turn boundary. Its answer reaches you as your next message, so there is no need to wait for it.`,
    `${verb} message to '${recipient.label}'`,
  );
});
