import { Schema, Struct } from 'effect';

import { Sha256Schema } from './identifiers';
import {
  BaseProposalFieldsSchema,
  TaskProposalFieldsSchema,
} from './proposalFields';
import { DiffHunkSchema, LineChangesSchema } from './lineChanges';
import { NonNegativeIntSchema } from './nonNegativeInt';

// A request's payload is what it asks. Which run asks and under which id
// are the view's pending request's.

/** A tool's edit of one file, as its request lists it; its content (the
 *  original and proposed text with their diff) is what `request.preview`
 *  answers while the request waits. */
export const ToolEditRequestSchema = Schema.Struct({
  /** The file's absolute path. */
  path: Schema.String,
  /** The path as a surface shows it: relative inside the workspace folder. */
  relativePath: Schema.String,
  sourceTool: Schema.String,
  lineChanges: LineChangesSchema,
});
/** A request to approve a tool's edit of one file. */
export type ToolEditRequest = typeof ToolEditRequestSchema.Type;

/** What a pending tool edit would change: the original and proposed
 *  content a host shows beside the request's path and line counts, and
 *  the diff between them, computed once where the request is built: its
 *  hunks and the 0-based line of the proposed text a diff view reveals
 *  first (null when nothing changed). A missing original file reads as
 *  empty text. `request.preview` answers it while the request waits. */
export const ToolEditContentSchema = Schema.Struct({
  originalContent: Schema.String,
  proposedContent: Schema.String,
  hunks: Schema.Array(DiffHunkSchema),
  firstChangedLine: Schema.NullOr(NonNegativeIntSchema),
});
/** A pending tool edit's content. */
export type ToolEditContent = typeof ToolEditContentSchema.Type;

/**
 * Hunks as unified-diff text lines, each preceded by its header. One header
 * policy: a `,1` range is omitted, the form `diff -u` and `git diff` emit.
 */
export function formatHunkLines(hunks: ToolEditContent['hunks']): string[] {
  const range = (start: number, lines: number) =>
    lines === 1 ? String(start) : `${start},${lines}`;
  return hunks.flatMap((hunk) => [
    `@@ -${range(hunk.oldStart, hunk.oldLines)} +${range(hunk.newStart, hunk.newLines)} @@`,
    ...hunk.lines,
  ]);
}

export const BashRequestSchema = Schema.Struct({
  command: Schema.String,
  cwd: Schema.optional(Schema.String),
});
/** A request to approve one shell command. */
export type BashRequest = typeof BashRequestSchema.Type;

/** A run asks a person to let a message, and its answer, cross between two
 *  projects. */
export const MessageRequestSchema = Schema.Struct({
  /** The recipient's title. */
  to: Schema.String,
  /** The recipient's project, by its folder. */
  project: Schema.String,
  message: Schema.String,
});
/** A request to send one message to another project. */
export type MessageRequest = typeof MessageRequestSchema.Type;

export const ToolCallRequestSchema = Schema.Struct({
  tool: Schema.String,
  /** The call's input as the tool reads it. */
  input: Schema.Json,
});
/** A request to approve one call of a tool that is not the shell: an app's
 *  own, an MCP server's, or a plugin's. */
export type ToolCallRequest = typeof ToolCallRequestSchema.Type;

/**
 * A run asks a person to trust an installed plugin as it is now, and load
 * it: what it is and where, and whether it carries native code, which runs
 * inside the process. `review` is the whole review a person reads, one
 * line each (what it contributes, its servers, programs, native code and
 * hooks, the files outside it they run); the other fields are what a
 * surface shows first.
 */
export const PluginTrustRequestSchema = Schema.Struct({
  /** The installed plugin's name. */
  plugin: Schema.String,
  version: Schema.optional(Schema.String),
  /** The digest trusting it records: every file it ships and what its
   *  servers and hooks run. */
  digest: Sha256Schema,
  /** Its folder. */
  path: Schema.String,
  /** Whether it carries native code: only a person's own answer trusts
   *  it. */
  native: Schema.Boolean,
  review: Schema.Array(Schema.String),
});
/** A request to trust an installed plugin, native code included. */
export type PluginTrustRequest = typeof PluginTrustRequestSchema.Type;

/**
 * A delegation awaiting approval: the agent and its prompt, and, for a
 * program (`task`), the files it works over and its arguments (`options`).
 * A chat delegation has no files but its media and no arguments.
 */
export const AgentProposalRequestSchema = BaseProposalFieldsSchema.mapFields(
  Struct.assign(TaskProposalFieldsSchema.fields),
).mapFields(
  Struct.assign({
    /** Runs a registered program over the files, not a conversation. */
    task: Schema.Boolean,
  }),
);
/** A request to approve an agent the run proposes to start. */
export type AgentProposalRequest = typeof AgentProposalRequestSchema.Type;

// ============================================================================
// User Question
// ============================================================================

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
export const UserQuestionAnswersSchema = Schema.Record(
  Schema.String,
  Schema.Union([Schema.String, Schema.Array(Schema.String)]),
);
/** A person's answers, by question (`UserQuestionAnswersSchema`). */
export type UserQuestionAnswers = typeof UserQuestionAnswersSchema.Type;

export const UserQuestionRequestSchema = Schema.Struct({
  questions: Schema.Array(UserQuestionPromptSchema)
    .check(Schema.isMinLength(1))
    .check(Schema.isMaxLength(3)),
  context: Schema.optional(Schema.String),
});
/** The questions a run asks a person, one to three. */
export type UserQuestionRequest = (typeof UserQuestionRequestSchema)['Type'];
