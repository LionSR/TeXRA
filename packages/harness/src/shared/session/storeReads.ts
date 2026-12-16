/**
 * What a session's store reads answer with, as schemas: each member of
 * `Session.records(runId)` ({@link RUN_RECORDS}) and what
 * `Session.deleteRuns` did ({@link RunDeletionSchema}). The SDK's types are
 * derived from them, and a process that answers another's session decodes
 * its answers with them.
 */
import { type Effect, Schema } from 'effect';

import {
  AssembleTraceResultSchema,
  ExportNodeSchema,
  RunEndSchema,
  RunIdSchema,
  RunFileEntrySchema,
} from '@shared/schemas';
import { RequestErrorSchema } from './runtimeRequest';
import { RunSetupSchema } from './sessionView';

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
  /** The latest nonempty assistant message as a person reads it, with
   *  provider reasoning hidden and tool calls omitted, or null. */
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
  readonly [K in keyof typeof RUN_RECORDS]: Effect.Effect<
    (typeof RUN_RECORDS)[K]['Type'],
    Error
  >;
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
