/**
 * The questions a run asks a person and how a surface answers them. Nothing
 * else a run does waits for anyone. A question lives in the process whose
 * run asks it, for as long as the call that asked waits
 * ({@link PendingRequestSchema}, which the session view lists); nothing of it
 * is stored, and its outcome reaches the model as the call's result.
 *
 * A request whose run stops or whose process exits is not answered: it goes
 * with the call that asked.
 */
import { Schema } from 'effect';

import { RunIdSchema } from './identifiers';

/** One question as the request stores it: the asking tool turns the
 *  model's nulls into absent fields and unset switches into `false`. */
const UserQuestionPromptSchema = Schema.Struct({
  question: Schema.NonEmptyString,
  header: Schema.optional(Schema.String.check(Schema.isMaxLength(12))),
  options: Schema.Array(
    Schema.Struct({
      label: Schema.NonEmptyString,
      description: Schema.optional(Schema.String),
    }),
  )
    .check(Schema.isMinLength(2))
    .check(Schema.isMaxLength(4)),
  multiSelect: Schema.Boolean,
  allowFreeText: Schema.Boolean,
});
/** One question a run asks, with its options. */
export type UserQuestionPrompt = typeof UserQuestionPromptSchema.Type;

/** A person's answers, by question: one option or free text, or several
 *  for a multi-select question. */
const UserQuestionAnswersSchema = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Array(Schema.String)]),
);
/** A person's answers, by question. */
export type UserQuestionAnswers = typeof UserQuestionAnswersSchema.Type;

const UserQuestionRequestSchema = Schema.Struct({
  questions: Schema.Array(UserQuestionPromptSchema)
    .check(Schema.isMinLength(1))
    .check(Schema.isMaxLength(3)),
  context: Schema.optional(Schema.String),
});
/** The questions a run asks a person, one to three. */
export type UserQuestionRequest = typeof UserQuestionRequestSchema.Type;

export const RequestDecisionSchema = Schema.Union([
  /** The answers, keyed by question text. */
  Schema.Struct({
    action: Schema.Literal('submit'),
    answers: UserQuestionAnswersSchema,
  }),
  /** A person passed on the questions, with a note for the agent or none. */
  Schema.Struct({
    action: Schema.Literal('skip'),
    feedback: Schema.optional(Schema.String),
  }),
  /** Nobody could be asked, and why. */
  Schema.Struct({ action: Schema.Literal('deny'), reason: Schema.String }),
]);
/** A person's or a host's answer to the questions a run waits on. */
export type RequestDecision = typeof RequestDecisionSchema.Type;

/** Questions a run waits on. The request id stays the same across windows
 *  and reconnects. A call that asks again receives a new id. */
export const PendingRequestSchema = Schema.Struct({
  runId: RunIdSchema,
  requestId: Schema.NonEmptyString,
  ...UserQuestionRequestSchema.fields,
});
