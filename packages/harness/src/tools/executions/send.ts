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
import { openProject } from '@agent/runtime/peerSessions';
import { requestApproval } from '@agent/runtime/requests';
import { SessionRoots } from '@platform/rootedFs';
import { ToolError, type RunId } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  acceptsFollowUp,
  runViewOf,
  type RunView,
  type SessionListing,
} from '@shared/session/sessionView';
import { escapeAttr, escapeText } from '@shared/utils/xmlEscape';
import { executed } from '@tools/core/result';

/**
 * A message as its recipient's model reads it. One from another project
 * names that project, which a reply has to name too.
 */
const framed = (
  message: string,
  { runId, label, project }: { runId: RunId; label: string; project?: string },
) =>
  [
    `<run-message from="${escapeAttr(runId)}" agent="${escapeAttr(label)}"${project === undefined ? '' : ` project="${escapeAttr(project)}"`}>`,
    escapeText(message),
    '</run-message>',
  ].join('\n');

const answer = (
  { id, label }: RunView,
  result: Effect.Success<ReturnType<Inbox['Service']['submit']>>,
  reply: string,
) => {
  if (result.status === 'failed')
    return Effect.fail(
      new ToolError(
        `'${label}' (${id}) did not accept the message: ${result.message}`,
      ),
    );
  const verb = result.status === 'sent' ? 'Sent' : 'Queued';
  return Effect.succeed(
    executed(
      `${verb} to '${label}' (${id}). It reads the message before its next model request, or at its next turn boundary. ${reply}`,
      `${verb} message to '${label}'`,
    ),
  );
};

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
  const { historyId } = (yield* SessionViewAccess).reader;
  const result = yield* (yield* Inbox).submit(
    target,
    {
      text: framed(message, { runId: caller, label: sender }),
      // The transcript links the sender by identity and truncates its own
      // preview. Preserve the whole message when the reader expands it.
      displayText: message,
      from: { kind: 'run', runId: caller },
    },
    { target: { historyId, createdAt: recipient.createdAt } },
  );
  return yield* answer(
    recipient,
    result,
    'A reply, if any, arrives as your own follow-up; use action: "wait" to block on it.',
  );
});

/**
 * Send `message` to run `target` of the open project at `project`, once a
 * person approves it: its text enters another project's work, so no policy
 * or grant of this run answers for them.
 */
export const sendToProject = Effect.fn('ExecutionsTool.sendToProject')(
  function* (caller: RunId, project: string, target: RunId, message: string) {
    const { workspace } = yield* SessionRoots;
    if (workspace === undefined)
      return yield* new ToolError(
        'Open a project folder first: a reply is addressed to it.',
      );
    const views = Context.get(yield* openProject(project), SessionViewAccess);
    const recipient = runViewOf(yield* views.latest, target);
    if (!recipient || !acceptsFollowUp(recipient))
      return yield* new ToolError(
        `No run ${target} in ${project} takes messages. List that project's runs to choose one.`,
      );
    const { historyId } = views.reader;
    const own = yield* (yield* SessionViewAccess).latest;
    const label = runViewOf(own, caller)?.label ?? caller;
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
    // The project may have closed or reopened while the person decided.
    const peer = yield* openProject(project);
    const result = yield* Context.get(peer, Inbox)
      .submit(
        target,
        {
          text: framed(message, { runId: caller, label, project: workspace }),
          displayText: message,
          from: {
            kind: 'run',
            runId: caller,
            elsewhere: { project: workspace, label },
          },
        },
        { target: { historyId, createdAt: recipient.createdAt } },
      )
      .pipe(Effect.provide(peer));
    return yield* answer(
      recipient,
      result,
      'It can reply only by sending a message to this run and project.',
    );
  },
);
