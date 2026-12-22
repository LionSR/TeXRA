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
import { ToolError, type RunId } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  runViewOf,
  type RunView,
  type SessionListing,
} from '@shared/session/sessionView';
import { escapeAttr, escapeText } from '@shared/utils/xmlEscape';
import { executed } from '@tools/core/result';

/**
 * Send `message` from the calling run to `recipient`, a run of `view`. Any
 * run may message any run in the project, whatever their places in the
 * supervision tree, and a message to a blocked or waiting run wakes it, as it
 * does one that ended. A run's message to a run its user stopped is refused,
 * and the sender is told: only the user's own message continues that run.
 */
export const sendToRun = Effect.fn('ExecutionsTool.send')(function* (
  caller: RunId,
  { view, run: recipient }: { view: SessionListing; run: RunView },
  message: string,
) {
  const target = recipient.id;
  if (target === caller) {
    return yield* new ToolError('A run cannot send a message to itself.');
  }
  const sender = runViewOf(view, caller)?.label ?? caller;
  const text = [
    `<run-message from="${escapeAttr(caller)}" agent="${escapeAttr(sender)}">`,
    escapeText(message),
    '</run-message>',
  ].join('\n');
  const { historyId } = (yield* SessionViewAccess).reader;
  const result = yield* (yield* Inbox).submit(
    target,
    {
      text,
      // The transcript links the sender by identity and truncates its own
      // preview. Preserve the whole message when the reader expands it.
      displayText: message,
      from: { kind: 'run', runId: caller },
    },
    { target: { historyId, createdAt: recipient.createdAt } },
  );
  const name = `'${recipient.label}' (${target})`;
  if (result.status === 'failed') {
    return yield* new ToolError(
      `${name} did not accept the message: ${result.message}`,
    );
  }
  const verb = result.status === 'sent' ? 'Sent' : 'Queued';
  return executed(
    `${verb} to ${name}. It reads the message before its next model request, or at its next turn boundary. A reply, if any, arrives as your own follow-up; use action: "wait" to block on it.`,
    `${verb} message to '${recipient.label}'`,
  );
});
