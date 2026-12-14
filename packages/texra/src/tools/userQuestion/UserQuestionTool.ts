import { Effect, Schema } from 'effect';

import {
  ToolContext,
  executed,
  defineTool,
  withLogChannel,
  optionalInput,
} from '@texra-ai/worldline/plugins';
import {
  formatResultCount,
  type UserQuestionPrompt,
} from '@texra-ai/worldline/schemas';

const CHANNEL = 'UserQuestionTool';

/** `"<base>: <detail>"` when a detail exists, else `"<base>."` */
function withDetail(base: string, detail: string | undefined): string {
  return detail ? `${base}: ${detail}` : `${base}.`;
}

const QuestionInputSchema = Schema.Struct({
  question: Schema.NonEmptyString,
  header: Schema.optional(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(12))),
  ),
  options: Schema.Array(
    Schema.Struct({
      label: Schema.NonEmptyString,
      description: Schema.optional(Schema.NullOr(Schema.String)),
    }),
  )
    .check(Schema.isMinLength(2))
    .check(Schema.isMaxLength(4)),
  multiSelect: Schema.optional(Schema.NullOr(Schema.Boolean)),
  allowFreeText: Schema.optional(Schema.NullOr(Schema.Boolean)),
});

/** The question as its request stores it: no nulls, both switches stated. */
function storedQuestion({
  question,
  header,
  options,
  multiSelect,
  allowFreeText,
}: typeof QuestionInputSchema.Type): UserQuestionPrompt {
  return {
    question,
    ...(header != null && { header }),
    options: options.map(({ label, description }) => ({
      label,
      ...(description != null && { description }),
    })),
    multiSelect: multiSelect ?? false,
    allowFreeText: allowFreeText ?? false,
  };
}

const AskUserQuestionInputSchema = Schema.Struct({
  questions: Schema.Array(QuestionInputSchema)
    .check(Schema.isMinLength(1))
    .check(Schema.isMaxLength(3))
    // The answers are keyed by question text, so two questions with one
    // wording would share one answer.
    .check(
      Schema.makeFilter(
        (questions) =>
          new Set(questions.map((q) => q.question)).size === questions.length,
        { message: 'Each question needs its own wording.' },
      ),
    )
    .annotate({
      description:
        'One to three questions for the user, each worded differently. Keep each question short and provide two to four clear options.',
    }),
  context: optionalInput(
    Schema.String,
    'Optional short context explaining why the answer is needed.',
  ),
});

type AskUserQuestionInput = typeof AskUserQuestionInputSchema.Type;

const askUserQuestion = Effect.fn('AskUserQuestionTool.execute')(function* (
  input: AskUserQuestionInput,
) {
  const { requests } = yield* ToolContext;
  yield* Effect.logInfo('User question requested').pipe(
    Effect.annotateLogs({
      data: input.questions[0]?.question.slice(0, 100) ?? '',
    }),
    withLogChannel(CHANNEL),
  );

  const { decision } = yield* requests.open({
    kind: 'userQuestion',
    data: {
      questions: input.questions.map(storedQuestion),
      ...(input.context != null && { context: input.context }),
    },
  });

  switch (decision.action) {
    case 'skip':
    case 'reject':
      return executed(
        withDetail('The user declined to answer', decision.feedback),
      );
    case 'cancel':
      return executed(
        withDetail('The user question was cancelled', decision.cause),
      );
    case 'deny':
      return executed(
        withDetail('The user question was denied', decision.reason),
      );
  }

  // `requests.open` answers with the decision its row decoded to.
  const { answers } = decision;
  const answerCount = Object.keys(answers).length;
  if (answerCount === 0) {
    return executed('The user submitted no answers.');
  }

  return executed(
    JSON.stringify({ answers }, null, 2),
    `Answered ${formatResultCount(answerCount, 'user question')}.`,
  );
});

export const AskUserQuestionTool = defineTool({
  name: 'ask_user_question',
  requiresApproval: 'inBody',
  description: `Ask one to three distinct questions when a user preference affects the next step. Offer two to four options each. Optional headers are limited to 12 characters. Enable \`allowFreeText\` for other answers.

Responses are JSON with an \`answers\` object mapping each question to a label, multiple labels or free text. If no one answers, the output explains why in plain text.`,
  schema: AskUserQuestionInputSchema,
  execute: askUserQuestion,
});
