import { Data, Schema, SchemaIssue, Struct } from 'effect';

import { ensureError } from '@utils/errors/errorMessage';

import { LineChangesSchema } from './lineChanges';
import { Sha256Schema } from './identifiers';
import { NonNegativeIntSchema, PositiveIntSchema } from './nonNegativeInt';

/**
 * Base schema for file references (metadata only, no binary data).
 * Used when binary data has been stripped for serialization/logging.
 */
const FileReferenceFieldsSchema = Schema.Struct({
  /** Workspace-relative or descriptive path for the file */
  path: Schema.String,
  mimeType: Schema.String,
  /** Optional human readable description */
  description: Schema.optional(Schema.String),
});
/** Whatever else a tool attached rides along as unknown keys. */
const anyExtraKeys = [Schema.Record(Schema.String, Schema.Unknown)] as const;
const FileReferenceSchema = Schema.StructWithRest(
  FileReferenceFieldsSchema,
  anyExtraKeys,
);
export type FileReference = typeof FileReferenceSchema.Type;

/**
 * Schema for file attachments with optional binary data.
 * Extends FileReferenceSchema with binary payload fields.
 */
const ToolFileAttachmentFieldsSchema = FileReferenceFieldsSchema.mapFields(
  Struct.assign({
    /** The file's bytes, when the tool holds them; absent, the file is read
     *  from `path`. */
    bytes: Schema.optional(Schema.instanceOf(Uint8Array)),
    /** Bytes the session store already holds under this address: a file a
     *  script relays from one of its calls' finished attachments. */
    digest: Schema.optional(Sha256Schema),
  }),
);
const ToolFileAttachmentSchema = Schema.StructWithRest(
  ToolFileAttachmentFieldsSchema,
  anyExtraKeys,
);
export type ToolFileAttachment = typeof ToolFileAttachmentSchema.Type;

/**
 * Schema for edit records in tool results.
 */
const EditRecordSchema = Schema.Struct({
  path: Schema.String,
  lineChanges: Schema.optional(LineChangesSchema),
  /** 1-based line number where the edit starts (for navigation) */
  startLine: Schema.optional(PositiveIntSchema),
});

// ============================================================================
// Schema issues
// ============================================================================

/** One schema issue: the dotted path of the field and the issue's message. */
export interface FormattedIssue {
  readonly path: string;
  readonly message: string;
}

const flattenIssue = SchemaIssue.makeFormatterStandardSchemaV1();

/**
 * Flatten a schema failure's issue tree into one row per leaf issue: the
 * dotted path of the field and the message, which a malformed-payload
 * diagnostic names the fields by.
 */
export function formatIssuesForDiagnostics(
  error: Schema.SchemaError,
): FormattedIssue[] {
  return flattenIssue(error.issue).issues.map((leaf) => ({
    path: (leaf.path ?? [])
      .map((segment) =>
        String(typeof segment === 'object' ? segment.key : segment),
      )
      .join('.'),
    message: leaf.message,
  }));
}

// ============================================================================
// ToolResult Schema
// ============================================================================

/**
 * Schema for tool run results.
 * Every field a tool wants surfaced to the model must be declared below —
 * there is no catchall, so an undeclared field is silently stripped rather
 * than reaching `formatToolResultAsText`.
 */
const ToolResultSharedFields = {
  /** User instruction that was processed */
  userInstruction: Schema.optional(Schema.String),
};

/** A `plugin.fact` of one of the calling tool's plugin's fact kinds
 *  (`Plugin.factKinds`), committed in its call's `tool.result` batch. */
export const ToolFactSchema = Schema.Struct({
  plugin: Schema.NonEmptyString,
  kind: Schema.NonEmptyString,
  /** The fact kind's version `value` is written at: a plugin changes its
   *  kinds without a core row version. */
  version: PositiveIntSchema,
  value: Schema.Json,
});
/** A fact a tool's call states about its run (`ToolFactSchema`). */
export type ToolFact = typeof ToolFactSchema.Type;

/**
 * A replacement of the run's own context a call asked for (the `context`
 * tool's `replace`): messages `[from, to)` of the view its response was
 * sent with are to be replaced by one message holding `with`, at the run's
 * next request boundary, where the loop writes the `context.edit` (cause
 * `edit`).
 */
export const ContextReplaceSchema = Schema.Struct({
  from: NonNegativeIntSchema,
  to: NonNegativeIntSchema,
  with: Schema.NonEmptyString,
});

/** An executed result as its `tool.result` row stores it, but for `files`
 *  (inline bytes from the tool, blob addresses in the row). */
const ExecutedResultFieldsSchema = Schema.Struct({
  status: Schema.Literal('executed'),
  /** Detailed output from the tool */
  output: Schema.optional(Schema.String),
  /** Brief summary of the tool run result */
  summary: Schema.optional(Schema.String),
  /** End the current model turn after this successful tool result is paired. */
  endTurn: Schema.optional(Schema.Boolean),
  /** Records of edits made during tool run */
  edits: Schema.optional(Schema.Array(EditRecordSchema)),
  /** What a script's `await` gets for this call in place of
   *  `{ output, summary }`: a tool whose answer is data, not prose. */
  value: Schema.optional(Schema.Json),
  /** `value` is the run's structured output (`submit_output`'s result). */
  submitsOutput: Schema.optional(Schema.Literal(true)),
  /** The replacement of the run's context this call asked for; the run's
   *  state keeps it waiting until the next request boundary. */
  contextEdit: Schema.optional(ContextReplaceSchema),
  /** The key a later call of the same tool in this run may take this result
   *  under instead of running again; only an executed result carries one. */
  reuseKey: Schema.optional(Schema.NonEmptyString),
  /** The call whose result this one took under its `reuseKey`. */
  reusedFrom: Schema.optional(Schema.NonEmptyString),
  ...ToolResultSharedFields,
});

/** What a tool returns: the stored fields, its attachments, and what its
 *  call commits beside the result. */
const ExecutedToolResultSchema = ExecutedResultFieldsSchema.mapFields(
  Struct.assign({
    /** File attachments (may contain binary data) */
    files: Schema.optional(Schema.Array(ToolFileAttachmentSchema)),
    /** Follow-ups queued on the calling run that this result answers (a
     *  child's report a wait returned): consumed in the call's result
     *  batch, so they leave the run's input only with the result. Not stored
     *  on the result. */
    consumedFollowUps: Schema.optional(Schema.Array(Schema.NonEmptyString)),
    /** Facts about the call's run, committed beside its `tool.result` as
     *  `plugin.fact` rows; never stored on the result itself. */
    facts: Schema.optional(Schema.Array(ToolFactSchema)),
  }),
);

const ErrorToolResultSchema = Schema.Struct({
  status: Schema.Literal('error'),
  /** Error message if tool run failed */
  error: Schema.NonEmptyString,
  /** The name of the Error a script's `await` throws; `ToolFailed` when
   *  absent. */
  name: Schema.optional(Schema.NonEmptyString),
  /** Brief summary for human-facing logs */
  summary: Schema.optional(Schema.String),
  ...ToolResultSharedFields,
});

/** The synthetic tool a run with an output schema submits its structured
 *  output through: its finished result's `value` is the run's output. */
export const STRUCTURED_OUTPUT_TOOL_NAME = 'submit_output';

/** The tool that starts a child of the calling run, on the system text
 *  and tools the call gives it or on an installed plugin's agent. */
export const AGENT_TOOL_NAME = 'agent' as const;

/** The tool that starts a registered program (`Plugin.programs`) as a child
 *  of the calling run. */
export const PROGRAM_TOOL_NAME = 'program';

/** The tool that starts a new top-level run of the session, with no parent:
 *  an independent task. */
export const TASK_TOOL_NAME = 'task';

/** The tool that runs a script. A script's own run makes its one call to it,
 *  whatever launched the run. */
export const SCRIPT_TOOL_NAME = 'script';

/** A script's function that runs the calling agent again as a child. */
export const SELF_TOOL_NAME = 'self';

/** The tool that reads run history and manages live runs. */
export const EXECUTIONS_TOOL_NAME = 'executions';

/** The `name` of the error result of a child call the user stopped: the
 *  script's rejection carries it, and {@link readsSkipped} reads it. */
export const SKIPPED_RESULT_NAME = 'Skipped';

/** A tool call's answer: executed, with its output, or an error. */
export const ToolResultSchema = Schema.Union([
  ExecutedToolResultSchema,
  ErrorToolResultSchema,
]);
/** A tool call's answer as the model reads it ({@link ToolResultSchema}). */
export type ToolResult = typeof ToolResultSchema.Type;

/**
 * A tool's own failure: the model reads `message` as the failed call's
 * result. Tagged, so a caller can recover it with `Effect.catchTag` and a
 * generator can `yield*` it directly.
 */
export class ToolError extends Data.TaggedError('ToolError')<{
  readonly message: string;
  /** Brief human-facing summary carried through to the ToolResult, when set. */
  readonly summary?: string;
  readonly cause?: unknown;
}> {
  constructor(
    message: string,
    options?: { cause?: unknown; summary?: string },
  ) {
    super({ message, ...options });
  }
}

/** What a tool's own code threw, as the `ToolError` its call fails with: a
 *  thrown `ToolError` as it is, anything else under its own message. */
export const asToolError = (cause: unknown): ToolError =>
  cause instanceof ToolError
    ? cause
    : new ToolError(ensureError(cause).message, { cause });

/** An attachment as its `tool.result` row holds it: its captured bytes by
 *  their session-store blob address (`blobAddress` of the base64), never
 *  inline, so the history a window or a resume reads carries no attachment
 *  bytes; a capture failure records the omission and its reason rather than
 *  a claim that bytes were included. */
export const FinishedAttachmentSchema = Schema.Struct({
  path: Schema.NonEmptyString,
  mimeType: Schema.NonEmptyString,
  description: Schema.optional(Schema.String),
  content: Schema.Union([
    Schema.Struct({ kind: Schema.Literal('stored'), digest: Sha256Schema }),
    Schema.Struct({
      kind: Schema.Literal('metadata-only'),
      reason: Schema.NonEmptyString,
    }),
  ]),
});

/** A call's result as its `tool.result` row stores it, decoded from the
 *  tool's result: `files` keep their path, mimeType and description (the
 *  bytes go to the row's attachments), and what the call commits beside
 *  its result (`consumedFollowUps`, `facts`) is dropped. */
export const FinishedToolResultSchema = Schema.Union([
  ExecutedResultFieldsSchema.mapFields(
    Struct.assign({
      files: Schema.optional(Schema.Array(FileReferenceFieldsSchema)),
    }),
  ),
  ErrorToolResultSchema,
]);
/** A call's result as its `tool.result` row stores it. */
export type FinishedToolResult = typeof FinishedToolResultSchema.Type;

/**
 * Whether a script's call reads as skipped: the dispatcher finished it
 * without running its body (its `tool.result` is `skipped`), or
 * the child it started stopped before answering (its error result is named
 * {@link SKIPPED_RESULT_NAME}). The script's stage and the `executions`
 * tool's script read both count a skip by this.
 */
export const readsSkipped = (
  skipped: boolean,
  result: FinishedToolResult | undefined,
): boolean =>
  skipped ||
  (result?.status === 'error' && result.name === SKIPPED_RESULT_NAME);
