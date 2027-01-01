/**
 * How a run's questions read wherever someone answers them: the progress
 * view's card, the terminal's card, Slack and the headless prompt.
 */
import type { UserQuestionRequest } from '@texra-ai/worldline/schemas';

/** The words of a question card. */
export const QUESTION_CARD = Object.freeze({
  submit: 'Submit',
  skip: 'Skip',
  /** What the note sent with a skip is for. */
  notePrompt: 'What should the agent do instead?',
  /** The card's ask, by how many questions it holds. */
  ask: (count: number): string =>
    count === 1 ? 'Answer a question' : `Answer ${count} questions`,
});

/** What a run asks in one line, for a row that shows what a task waits for:
 *  the question itself, or how many there are. */
export function requestAsk({
  questions,
}: Pick<UserQuestionRequest, 'questions'>): string {
  const [first] = questions;
  return first && questions.length === 1
    ? first.question
    : QUESTION_CARD.ask(questions.length);
}
