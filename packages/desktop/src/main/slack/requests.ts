// Node imports
import { hash } from 'node:crypto';

// Third-party imports
import { Array as Arr, Effect } from 'effect';

// Local imports - the same requests and answers as the desktop panel
import type { Session } from '@texra-ai/worldline';
import {
  headExcerpt,
  runViewOf,
  type PendingRequest,
  type RequestDecision,
  type RunId,
  type RuntimeCommand,
  type SessionListing,
} from '@texra-ai/worldline/schemas';
import {
  typedUserQuestionEntry,
  userQuestionDecision,
} from '@texra/shared/session/userQuestionAnswer';
import { QUESTION_CARD } from '@ui/copy/requestCards';
import type { SlackButton } from '@cloud/slack';
import { SlackFailed, SLACK_MESSAGE_LIMIT } from './relay.js';

type DecideCommand = Extract<RuntimeCommand, { kind: 'request.decide' }>;

const decideCommand = (
  { runId, requestId }: PendingRequest,
  decision: RequestDecision,
): DecideCommand => ({ kind: 'request.decide', runId, requestId, decision });

/** Only the pending requests of this Slack conversation, including its children. */
export const requestsFor = (listing: SessionListing, root: RunId) =>
  listing.requests.filter(
    (request) => runViewOf(listing, request.runId)?.rootId === root,
  );

/** The same form as the terminal. Multiple questions take one line each. */
function typedAnswer(request: PendingRequest, text: string) {
  const lines = text.split('\n');
  const { questions } = request;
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
  return decideCommand(
    request,
    userQuestionDecision(
      questions,
      answers.map(({ entry }) => entry),
    ),
  );
}

/** The button contains only an opaque choice ID. Rebuild the choices from
 * the live request on every click. */
export function requestCard(request: PendingRequest) {
  const { questions, context } = request;
  const buttons: SlackButton[] = [];
  const choices = new Map<string, DecideCommand>();
  const offer = (label: string, decision: RequestDecision) => {
    const command = decideCommand(request, decision);
    const value = hash('sha256', JSON.stringify(command), 'hex');
    choices.set(value, command);
    buttons.push({ label, value });
  };
  const lines = context ? [context] : [];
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
  offer(QUESTION_CARD.skip, { action: 'skip' });
  const text = lines.join('\n');
  if (text.length > SLACK_MESSAGE_LIMIT) {
    // No answer to a question the user could not read in full.
    buttons.length = 0;
    choices.clear();
    return {
      text: `${headExcerpt(text, 2500)}\nOpen TeXRA to review and answer the full request.`,
      buttons,
      choices,
    };
  }
  return { text, buttons, choices };
}

/** Accept only answers the current panel could submit. */
export const answerRequest = Effect.fn('slack.answer')(function* (
  session: Session,
  requests: readonly PendingRequest[],
  body: { readonly text: string } | { readonly action: string },
) {
  if ('text' in body) {
    const [question, ...others] = requests;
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
    const command = requestCard(request).choices.get(body.action);
    if (command) {
      yield* session.request(command);
      return true;
    }
  }
  return false;
});
