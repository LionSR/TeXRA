/**
 * `executions send`: put a message on another run's input, the way a
 * terminal session types into another pane. The one verb for every
 * run-to-run message: an orchestrator's follow-up to its subagent, a
 * subagent's note to its orchestrator, a peer's message to a sibling. A
 * child's automatic report rides the same row (its run's end), so the
 * recipient reads every one of them the same way, at its next turn boundary.
 */

// Third-party imports
import { Effect } from 'effect';

// Local imports
import { Inbox } from '@agent/followUp/Inbox';
import { openProject } from '@agent/runtime/peerSessions';
import { requestApproval } from '@agent/runtime/requests';
import { SessionRoots } from '@platform/rootedFs';
import { ToolError, type RunId } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  acceptsFollowUp,
  runViewOf,
  type RunView,
} from '@shared/session/sessionView';
import { escapeAttr, escapeText } from '@shared/utils/xmlEscape';
import { executed } from '@tools/core/result';

/**
 * Send `message` from the calling run to `recipient`, a run of this project
 * or of the open `project`. Any run may message any run, whatever their
 * places in the supervision tree, and a message to a blocked or waiting run
 * wakes it, as it does one that ended. A run's message to a run its user
 * stopped is refused, and the sender is told: only the user's own message
 * continues that run. A person approves each message to another project: its
 * text enters that project's work, so no policy or grant of this run answers
 * for them.
 */
export const sendToRun = Effect.fn('ExecutionsTool.send')(function* (
  caller: RunId,
  recipient: RunView,
  message: string,
  project?: string | null,
) {
  const target = recipient.id;
  const own = yield* (yield* SessionViewAccess).latest;
  const label = runViewOf(own, caller)?.label ?? caller;
  const across = (yield* openProject(project)) !== undefined;
  const { workspace } = yield* SessionRoots;
  if (!across && target === caller)
    return yield* new ToolError('A run cannot send a message to itself.');
  if (across) {
    if (workspace === undefined)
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
        kind: 'bash',
        data: {
          command: `Send a message to "${recipient.description ?? recipient.label}" in ${project}:\n\n${message}`,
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
    across && workspace !== undefined
      ? { project: workspace, label }
      : undefined;
  // A reply to another project has to name it.
  const address = elsewhere
    ? ` project="${escapeAttr(elsewhere.project)}"`
    : '';
  const submit = Effect.gen(function* () {
    const { historyId } = (yield* SessionViewAccess).reader;
    return yield* (yield* Inbox).submit(
      target,
      {
        text: [
          `<run-message from="${escapeAttr(caller)}" agent="${escapeAttr(label)}"${address}>`,
          escapeText(message),
          '</run-message>',
        ].join('\n'),
        // The transcript links the sender by identity and truncates its own
        // preview. Preserve the whole message when the reader expands it.
        displayText: message,
        from: { kind: 'run', runId: caller, elsewhere },
      },
      { target: { historyId, createdAt: recipient.createdAt } },
    );
  });
  // The project may have closed or reopened while the person decided.
  const peer = yield* openProject(project);
  const result = yield* peer ? Effect.provide(submit, peer) : submit;
  const name = `'${recipient.label}' (${target})`;
  if (result.status === 'failed') {
    return yield* new ToolError(
      `${name} did not accept the message: ${result.message}`,
    );
  }
  const verb = result.status === 'sent' ? 'Sent' : 'Queued';
  const reply = across
    ? 'It answers by a message of its own, which its user approves and which reaches you as your next message.'
    : 'Its answer reaches you as your next message, so there is no need to wait for it.';
  return executed(
    `${verb} to ${name}. It reads the message before its next model request, or at its next turn boundary. ${reply}`,
    `${verb} message to '${recipient.label}'`,
  );
});
