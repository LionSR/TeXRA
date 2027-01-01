// Third-party imports
import { Duration, Schema } from 'effect';
import {
  AgentConfigSchema,
  FileFieldsSchema,
  ProjectRunSchema,
} from '@texra-ai/worldline/schemas';

/** How long the member can answer a review sent to Slack. */
export const BOT_REVIEW_WINDOW = Duration.hours(24);

/** How long a window has to carry out one of the Bot's requests, a review
 *  in Slack excluded. */
export const BOT_REQUEST_WITHIN = Duration.minutes(10);

/** The destination and work a request names, shared by tool inputs and
 * the review every host presents before dispatch. */
export const BotProject = Schema.Struct({
  project: ProjectRunSchema.fields.workspace.check(Schema.isMinLength(1)),
});
export const ProjectChange = Schema.Literals(['open', 'show', 'close']);
export const BotTask = Schema.Struct({ task: ProjectRunSchema.fields.runId });
export const TaskMessage = Schema.Struct({
  instruction: Schema.toType(AgentConfigSchema.fields.instruction).check(
    Schema.isPattern(/\S/),
  ),
});
/** A launch always shows the resolved choice, including inherited defaults. */
export const TaskAgent = Schema.Struct({
  agent: Schema.NonEmptyString.check(Schema.isTrimmed()),
  model: AgentConfigSchema.fields.model.check(
    Schema.isMinLength(1),
    Schema.isTrimmed(),
  ),
});
export const ProgramFiles = Schema.Struct({
  name: Schema.NonEmptyString,
  inputFiles: Schema.toType(FileFieldsSchema.fields.inputFiles),
  contextFiles: Schema.toType(FileFieldsSchema.fields.contextFiles),
  mediaFiles: Schema.toType(FileFieldsSchema.fields.mediaFiles),
});
const destination = {
  ...BotProject.fields,
  name: Schema.NonEmptyString,
};

/** The user may accept or decline exactly this operation. */
export const BotReview = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('slack'),
    name: Schema.NonEmptyString,
    member: Schema.NonEmptyString,
    channel: Schema.NonEmptyString,
    thread: Schema.optional(Schema.String),
    instruction: Schema.NonEmptyString,
  }),
  Schema.Struct({
    ...destination,
    kind: ProjectChange,
  }),
  Schema.Struct({
    ...destination,
    ...TaskMessage.fields,
    kind: Schema.Literal('start'),
    ...TaskAgent.fields,
    program: Schema.optional(ProgramFiles),
  }),
  Schema.Struct({
    ...destination,
    ...TaskMessage.fields,
    kind: Schema.Literal('send'),
    title: ProjectRunSchema.fields.label,
    ...BotTask.fields,
  }),
]);
export type BotReview = typeof BotReview.Type;

/** The same action is offered in the window or in the originating thread. */
export function botReviewLabels({
  name,
  kind,
}: BotReview): readonly [title: string, action: string] {
  const labels: Record<BotReview['kind'], readonly [string, string]> = {
    slack: [`Send a Slack message in ${name}?`, 'Send'],
    start: [`Start a task in ${name}?`, 'Start task'],
    send: [`Send a message in ${name}?`, 'Send message'],
    open: [`Add ${name} to Projects?`, 'Open project'],
    show: [`Open and switch to ${name}?`, 'Show project'],
    close: [`Close ${name} in TeXRA?`, 'Close project'],
  };
  return labels[kind];
}
