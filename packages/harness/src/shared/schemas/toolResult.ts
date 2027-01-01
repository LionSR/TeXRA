import { Data, Schema, SchemaIssue, Struct } from 'effect';

import { ensureError } from '@utils/errors/errorMessage';

import { DiffHunkSchema, LineChangesSchema } from './lineChanges';
import { Sha256Schema } from './identifiers';
import { NonNegativeIntSchema, PositiveIntSchema } from './nonNegativeInt';

/** The fields every file attachment names: its path, type and description. */
const FileReferenceFieldsSchema = Schema.Struct({
  /** The file's name as the tool shows it; never read back. */
  path: Schema.NonEmptyString,
  mimeType: Schema.NonEmptyString,
  /** Optional human readable description */
  description: Schema.optional(Schema.String),
});
/** Whatever else a tool attached rides along as unknown keys. */
const anyExtraKeys = [Schema.Record(Schema.String, Schema.Unknown)] as const;
/** What a `tool.result` row holds of a file: the address of its captured
 *  base64 text, or the reason none was captured. */
const CapturedContentSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('stored'), digest: Sha256Schema }),
  Schema.Struct({
    kind: Schema.Literal('metadata-only'),
    reason: Schema.NonEmptyString,
  }),
]);
/** A file a tool attaches: the reference fields, and its bytes or what a
 *  row already captured of it. */
const ToolFileAttachmentFieldsSchema = FileReferenceFieldsSchema.mapFields(
  Struct.assign({
    /** The file's bytes. A tool that withholds them says why in
     *  `description`. An image too large for a model has none stored,
     *  whichever tool attached it (`captureAttachments`). */
    bytes: Schema.optional(Schema.Uint8Array),
    /** The file as one of a script's calls' rows captured it, which the
     *  script relays unchanged (`FinishedAttachmentSchema`). */
    content: Schema.optional(CapturedContentSchema),
  }),
);
const ToolFileAttachmentSchema = Schema.StructWithRest(
  ToolFileAttachmentFieldsSchema,
  anyExtraKeys,
);
export type ToolFileAttachment = typeof ToolFileAttachmentSchema.Type;

/** One file a call changed. */
export const EditRecordSchema = Schema.Struct({
  /** Relative to the run's working directory when it has one and to the
   *  project otherwise, or absolute. */
  path: Schema.String,
  /** The call removed the file. */
  deleted: Schema.optional(Schema.Literal(true)),
  lineChanges: Schema.optional(LineChangesSchema),
  /** 1-based line number where the edit starts (for navigation) */
  startLine: Schema.optional(PositiveIntSchema),
  /** What the edit changed in the file, when the tool wrote it through the
   *  approval flow. The hunks carry their own context, so a host can take
   *  the edit back out of the file as it stands and show the two side by
   *  side, with no copy of the file kept from before. */
  hunks: Schema.optional(Schema.Array(DiffHunkSchema)),
});

/** One file a call changed (`EditRecordSchema`). */
export type EditRecord = typeof EditRecordSchema.Type;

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
 * The fields both result shapes share. Every field a tool wants surfaced to
 * the model must be declared on the shapes below — there is no catchall, so
 * an undeclared field is silently stripped rather than reaching
 * `formatToolResultAsText`.
 */
const ToolResultSharedFields = {
  /** User instruction that was processed */
  userInstruction: Schema.optional(Schema.String),
};

/** A fact a tool's call states about its run, of one of its plugin's fact
 *  kinds (`Plugin.factKinds`): the plugin is the tool's. */
const StatedFactSchema = Schema.Struct({
  kind: Schema.NonEmptyString,
  /** The fact kind's version `value` is written at: a plugin changes its
   *  kinds without a core row version. */
  version: PositiveIntSchema,
  value: Schema.Json,
});
/** A fact a tool's call states about its run (`ToolResult.facts`). */
export type StatedFact = typeof StatedFactSchema.Type;

/** A `plugin.fact` row's fields: a stated fact and the plugin whose tool
 *  stated it, committed in its call's `tool.result` batch. */
export const ToolFactSchema = StatedFactSchema.mapFields(
  Struct.assign({ plugin: Schema.NonEmptyString }),
);
/** A `plugin.fact` row's fields (`ToolFactSchema`). */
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
  /** With `reuseKey`, the revision of the program or plugin agent the
   *  child ran. A later call takes the result only at that revision. */
  revision: Schema.optional(Sha256Schema),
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
    facts: Schema.optional(Schema.Array(StatedFactSchema)),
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
export const AGENT_TOOL_NAME = 'subagent' as const;

/** The tool that starts a plugin's program (`Plugin.scriptModules`) as a child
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

/** A `tool.result` row holds the address of the captured base64 text or
 *  the reason capture failed. Reading the history leaves the bytes in the
 *  session store. */
export const FinishedAttachmentSchema = FileReferenceFieldsSchema.mapFields(
  Struct.assign({ content: CapturedContentSchema }),
);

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

/**
 * Where a script's call stands by its latest result: none yet
 * (`unfinished`: whether it is running, waiting or was cut short is what its
 * reader knows of the run), executed (`completed`, naming the call whose
 * result it took when it reused one), or an error result that reads skipped
 * ({@link readsSkipped}) or failed.
 */
export type ScriptCallOutcome =
  | { readonly status: 'unfinished' }
  | { readonly status: 'completed'; readonly reusedFrom?: string }
  | { readonly status: 'skipped' | 'failed'; readonly error: string };

/** The one reading of a script call's result, which its stage's row and its
 *  background run's summary both apply: a `tool.result` payload, or the
 *  card the transcript closed with it. */
export const scriptCallOutcome = (
  answer:
    | {
        readonly result?: FinishedToolResult;
        readonly skipped?: true;
      }
    | undefined,
): ScriptCallOutcome => {
  const result = answer?.result;
  if (result === undefined) return { status: 'unfinished' };
  if (result.status === 'error')
    return {
      status: readsSkipped(answer?.skipped === true, result)
        ? 'skipped'
        : 'failed',
      error: result.error,
    };
  return { status: 'completed', reusedFrom: result.reusedFrom };
};
