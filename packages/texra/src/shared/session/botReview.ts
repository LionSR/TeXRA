// Third-party imports
import { Schema } from 'effect';
import {
  AgentConfigSchema,
  FileFieldsSchema,
  ProjectRunSchema,
} from '@texra-ai/worldline/schemas';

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
