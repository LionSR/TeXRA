/**
 * What a session's store reads answer with, as schemas: each member of
 * `Session.records` ({@link RUN_RECORDS}) and what
 * `Session.deleteRuns` did ({@link RunDeletionSchema}). The SDK's types are
 * derived from them, and a process that answers another's session decodes
 * its answers with them.
 */
import { type Effect, Schema, Struct } from 'effect';

import {
  AssembleTraceResultSchema,
  ExportNodeSchema,
  NonNegativeIntSchema,
  PositiveIntSchema,
  RunEndSchema,
  RunIdSchema,
  RunFileEntrySchema,
} from '@shared/schemas';
import { RequestErrorSchema } from './runtimeRequest';
import { ProjectRunSchema, RunSetupSchema } from './sessionView';

/** The run as it was selected from a listing. */
export const SelectedRunSchema = ProjectRunSchema.mapFields(
  Struct.pick(['runId', 'historyId', 'createdAt']),
);

/** A bare id addresses its current owner. A selection made from a listing
 * stays bound to the store and creation commit observed by the reader. */
export const RunReferenceSchema = Schema.Union([
  RunIdSchema,
  SelectedRunSchema,
]);
/** A current run id or the specific task selected by the reader. */
export type RunReference = typeof RunReferenceSchema.Type;

const DisplayMessage = Schema.Struct({
  role: Schema.Literals(['user', 'assistant']),
  content: Schema.String,
  truncated: Schema.Boolean,
});

/** A zero-based range of displayed messages and the character budget per message. */
export const MessagePageQuerySchema = Schema.Struct({
  offset: NonNegativeIntSchema,
  limit: PositiveIntSchema,
  characters: PositiveIntSchema,
});

/** Provider reasoning has no position in a page of displayed messages. */
export const MessagePageSchema = Schema.Struct({
  total: NonNegativeIntSchema,
  messages: Schema.Array(DisplayMessage),
});

/** Messages in conversation order, numbered from one in the complete
 *  export. The count includes omitted nodes such as provider reasoning. */
const ConversationExcerptSchema = Schema.Struct({
  messageCount: PositiveIntSchema,
  messages: Schema.Array(
    Schema.Struct({
      index: PositiveIntSchema,
      ...DisplayMessage.fields,
    }),
  ),
});
/** Numbered messages and the size of the conversation they came from. */
export type ConversationExcerpt = typeof ConversationExcerptSchema.Type;

/**
 * One run's committed records (`Session.records`), by member: what each
 * answers with. A run that never existed or was removed reads as absent: no
 * config, no end, nothing to resume.
 */
export const RUN_RECORDS = Object.freeze({
  /** Its setup, title and lifecycle in one read. Null for a missing run. */
  readSetup: Schema.NullOr(RunSetupSchema),
  /** The report its agent wrote, or null. */
  readReport: Schema.NullOr(Schema.String),
  /** Its terminal fact (outcome, error, output, usage, and a process run's
   *  exit: its code, and whether it timed out), or null while it has not
   *  ended. */
  readRunEnd: Schema.NullOr(RunEndSchema),
  /** The workspace files its finished calls edited that are still there,
   *  under its working directory, by path. */
  readWorkspaceFiles: Schema.Array(RunFileEntrySchema),
  /** The skills its latest step listed. */
  readSkills: Schema.Array(Schema.String),
  /** Its conversation as every conversation view renders it. */
  readConversation: Schema.Array(ExportNodeSchema),
  /** The latest assistant answer or up to three recent messages if there
   *  is no answer. Longer messages show their first 4,000 characters and
   *  an omission notice. Null for no text. */
  readConversationPreview: Schema.NullOr(ConversationExcerptSchema),
  /** The latest nonempty assistant answer, skipping tool calls and
   *  provider reasoning, or null if the run has no such answer. */
  readLatestReply: Schema.NullOr(Schema.String),
  /** Its exported trace: its display rows and its record
   *  (`assembleTrace`), or why it has none. */
  readTrace: AssembleTraceResultSchema,
});

/**
 * One run's committed records (`Session.records`), read from the session's
 * store as of each call (`RUN_RECORDS` in `@texra-ai/worldline/schemas`).
 * A read fails with the store's
 * error, or, on a session another process holds, with why that process did
 * not answer.
 */
export type RunRecords = {
  readonly [K in keyof typeof RUN_RECORDS]: (
    run: RunReference,
  ) => Effect.Effect<(typeof RUN_RECORDS)[K]['Type'], Error>;
} & {
  /** A zero-based page. Exclude provider reasoning before counting, show
   * tool calls by name and shorten each message to the requested budget. */
  readonly readMessages: (
    run: RunReference,
    query: typeof MessagePageQuerySchema.Type,
  ) => Effect.Effect<typeof MessagePageSchema.Type, Error>;
};

/** What `Session.deleteRuns` did with the runs it was asked for. */
export const RunDeletionSchema = Schema.Struct({
  deleted: Schema.Array(RunIdSchema),
  /** Held by a live owner: left as is. */
  active: Schema.Array(RunIdSchema),
  failed: Schema.Array(
    Schema.Struct({ runId: RunIdSchema, error: RequestErrorSchema }),
  ),
});
/** What `Session.deleteRuns` did (`RunDeletionSchema` in
 *  `@texra-ai/worldline/schemas`). */
export type RunDeletion = typeof RunDeletionSchema.Type;
