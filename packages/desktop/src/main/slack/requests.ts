// Node imports
import { hash } from 'node:crypto';

// Third-party imports
import { Array as Arr, Effect } from 'effect';

// Local imports - the same requests, grants and answers as the desktop panel
import type { Session } from '@texra-ai/worldline';
import {
  formatHunkLines,
  getProposalFileGroups,
  headExcerpt,
  offeredGrant,
  runViewOf,
  type PendingRequest,
  type RunId,
  type SessionListing,
} from '@texra-ai/worldline/schemas';
import {
  APPROVE_SESSION_ACTION,
  REQUEST_ACTIONS,
  declineDecision,
  runDecisionRequest,
  type RunDecision,
} from '@texra/shared/session/surfaceDecision';
import {
  typedUserQuestionEntry,
  userQuestionDecision,
} from '@texra/shared/session/userQuestionAnswer';
import {
  DELEGATION_APPROVAL_COPY,
  runGrantLabel,
} from '@ui/copy/delegationApproval';
import {
  messageRecipientLines,
  pluginTrustAsk,
  pluginTrustLines,
  proposalAsk,
  proposalLines,
  proposalText,
  REQUEST_ASK,
  requestDeclineLabel,
  requestPrimaryLabel,
  toolCallFacts,
} from '@ui/copy/requestCards';
import type { SlackButton } from '@cloud/slack';
import { SlackFailed, SLACK_MESSAGE_LIMIT } from './relay.js';

/** Only the pending requests of this Slack conversation, including its children. */
export const requestsFor = (listing: SessionListing, root: RunId) =>
  listing.requests.filter(
    (request) => runViewOf(listing, request.runId)?.rootId === root,
  );

/** The same form as the terminal. Multiple questions take one line each. */
function typedAnswer(request: PendingRequest, text: string) {
  const { payload } = request;
  if (payload.kind !== 'userQuestion') return undefined;
  const lines = text.split('\n');
  const { questions } = payload.data;
  if (lines.length !== questions.length) return undefined;
  const answers = Arr.zipWith(questions, lines, (question, line) => ({
    question,
    entry: typedUserQuestionEntry(line, question),
  }));
  if (
    answers.some(
      ({ question, entry }) =>
        (entry.text && !question.allowFreeText) ||
        !(entry.text || entry.selected.length),
    )
  )
    return undefined;
  return runDecisionRequest(
    request,
    userQuestionDecision(
      questions,
      answers.map(({ entry }) => entry),
    ),
  );
}

/** The button contains only an opaque choice ID. Rebuild the choices from
 * the live request on every click, including the current grant offer. */
export const requestCard = Effect.fn('slack.requestCard')(function* (
  session: Session,
  request: PendingRequest,
) {
  const { runId, requestId, payload } = request;
  const buttons: SlackButton[] = [];
  const choices = new Map<string, ReturnType<typeof runDecisionRequest>>();
  const offer = (label: string, decision: RunDecision) => {
    const command = runDecisionRequest(request, decision);
    const value = hash('sha256', JSON.stringify(command), 'hex');
    choices.set(value, command);
    buttons.push({ label, value });
  };
  const lines: string[] = [];
  switch (payload.kind) {
    case 'bash': {
      const { command, cwd } = payload.data;
      lines.push(
        cwd ? `${REQUEST_ASK.command} in ${cwd}` : REQUEST_ASK.command,
        command,
      );
      break;
    }
    case 'message':
      lines.push(
        REQUEST_ASK.message,
        ...messageRecipientLines(payload.data),
        REQUEST_ASK.messageAnswer,
        payload.data.message,
      );
      break;
    case 'toolCall': {
      const { ask, input } = toolCallFacts(payload.data);
      lines.push(ask, input);
      break;
    }
    case 'toolEdit': {
      const { preview } = yield* session.request({
        kind: 'request.preview',
        runId,
        requestId,
      });
      if (!preview) return;
      lines.push(
        `${REQUEST_ASK.edit} ${payload.data.relativePath}`,
        ...formatHunkLines(preview.hunks),
      );
      break;
    }
    case 'pluginTrust':
      lines.push(
        pluginTrustAsk(payload.data),
        ...pluginTrustLines(payload.data),
      );
      break;
    case 'proposal': {
      const data = payload.data;
      lines.push(
        proposalAsk(data),
        ...proposalLines(data).map(({ label, text }) =>
          label === undefined ? text : `${label}: ${text}`,
        ),
        ...getProposalFileGroups(data).flatMap(({ label, files }) => [
          `${label}:`,
          ...files,
        ]),
        proposalText(data),
      );
      break;
    }
    case 'userQuestion': {
      const { questions, context } = payload.data;
      if (context) lines.push(context);
      for (const question of questions) {
        lines.push(question.question);
        for (const [index, option] of question.options.entries()) {
          const label = `${index + 1}. ${option.label}`;
          lines.push(
            option.description ? `${label} — ${option.description}` : label,
          );
          if (questions.length === 1 && !question.multiSelect)
            offer(
              label.length <= 75 ? label : `Option ${index + 1}`,
              userQuestionDecision(questions, [
                { selected: [option.label], text: '' },
              ]),
            );
        }
        if (question.allowFreeText)
          lines.push('You can also type your own answer.');
        if (question.multiSelect)
          lines.push('Separate multiple choices with commas.');
      }
      lines.push(
        'Reply with option numbers, one line per question. In a channel, include @texra.',
      );
      break;
    }
  }
  if (payload.kind !== 'userQuestion') {
    offer(requestPrimaryLabel(payload.kind), REQUEST_ACTIONS[payload.kind].y);
    const grant = offeredGrant(
      request,
      runViewOf(session.view.current().listing, runId),
    );
    if (grant) {
      if (grant === 'all')
        lines.push(DELEGATION_APPROVAL_COPY.progressViewToggle);
      offer(runGrantLabel(grant), { action: APPROVE_SESSION_ACTION });
    }
  }
  offer(requestDeclineLabel(payload.kind), declineDecision(payload.kind));
  const text = lines.join('\n');
  if (text.length > SLACK_MESSAGE_LIMIT) {
    // No approval of a command or edit the user could not read in full.
    buttons.length = 0;
    choices.clear();
    return {
      text: `${headExcerpt(text, 2500)}\nOpen TeXRA to review and answer the full request.`,
      buttons,
      choices,
    };
  }
  return { text, buttons, choices };
});

/** Accept only answers the current panel could submit. */
export const answerRequest = Effect.fn('slack.answer')(function* (
  session: Session,
  requests: readonly PendingRequest[],
  body: { readonly text: string } | { readonly action: string },
) {
  if ('text' in body) {
    const [question, ...others] = requests.filter(
      (r) => r.payload.kind === 'userQuestion',
    );
    if (!question) return false;
    const cmd =
      others.length === 0 ? typedAnswer(question, body.text) : undefined;
    if (!cmd)
      return yield* new SlackFailed({
        message:
          'Reply with one answer per question, or open TeXRA to answer the pending questions.',
      });
    yield* session.request(cmd);
    return true;
  }
  for (const request of requests) {
    const card = yield* requestCard(session, request);
    const command = card?.choices.get(body.action);
    if (command) {
      yield* session.request(command);
      return true;
    }
  }
  return false;
});
