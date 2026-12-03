import { Effect, Schema, Struct } from 'effect';

import { ModelFailureSchema } from './errors';
import { RunIdSchema, Sha256Schema } from './identifiers';
import { PlanSchema } from './plan';
import { MODEL_PROVIDERS } from './runInput';
import {
  BaseProposalFieldsSchema,
  TaskProposalFieldsSchema,
} from './proposalFields';
import { DeclinableUsageRouteSchema } from './usage';
import { NonNegativeIntSchema } from './nonNegativeInt';

/** The fields the bash, tool edit and question requests share. */
const RequestBaseSchema = Schema.Struct({
  requestId: Schema.String,
  runId: RunIdSchema,
});

export const ToolEditRequestSchema = RequestBaseSchema.mapFields(
  Struct.assign({
    path: Schema.String,
    relativePath: Schema.String,
    sourceTool: Schema.String,
    addedLines: NonNegativeIntSchema,
    removedLines: NonNegativeIntSchema,
    /** The address of the proposal's content (`ToolEditContent`: the
     *  original and proposed text with their diff) in the session's blob
     *  store, stored with the request's row; `request.preview` reads it. */
    content: Sha256Schema,
  }),
);
/** A request to approve a tool's edit of one file. */
export type ToolEditRequest = typeof ToolEditRequestSchema.Type;

/** One unified-diff hunk: the line ranges it spans on each side, and its
 *  lines, each marked ` `, `-` or `+` (`\` notes a missing final newline). */
const DiffHunkSchema = Schema.Struct({
  oldStart: Schema.Int,
  oldLines: Schema.Int,
  newStart: Schema.Int,
  newLines: Schema.Int,
  lines: Schema.Array(Schema.String),
});

/** What a pending tool edit would change: the original and proposed
 *  content a host shows beside the request's path and line counts, and
 *  the diff between them, computed once where the request is built: its
 *  hunks and the 0-based line of the proposed text a diff view reveals
 *  first (null when nothing changed). `request.preview` reads the stored
 *  proposal named by `ToolEditRequest.content` and renders a missing
 *  original file as empty text. The stored proposal distinguishes absence
 *  from an empty file so applying it detects concurrent creation. */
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

// Null records a missing file; an empty string records an existing empty one.
// The preview wire contract renders either as empty text.
const StoredToolEditContentSchema = ToolEditContentSchema.mapFields(
  Struct.assign({ originalContent: Schema.NullOr(Schema.String) }),
);

/** Read the proposal named by a durable edit request. A missing or malformed
 *  blob is a corrupt store, never permission to use a recomputed proposal. */
export const readToolEditContent = (
  readBlobs: (
    digests: readonly string[],
  ) => Effect.Effect<(digest: string) => string, Error>,
  address: ToolEditRequest['content'],
): Effect.Effect<typeof StoredToolEditContentSchema.Type> =>
  Effect.map(Effect.orDie(readBlobs([address])), (held) =>
    Schema.decodeUnknownSync(
      Schema.fromJsonString(StoredToolEditContentSchema),
    )(held(address)),
  );

export const BashRequestSchema = RequestBaseSchema.mapFields(
  Struct.assign({
    command: Schema.String,
    cwd: Schema.optional(Schema.String),
  }),
);
/** A request to approve one shell command. */
export type BashRequest = typeof BashRequestSchema.Type;

/**
 * A run asks a person to trust an installed plugin as it is now, and load
 * it: what it is and where, and whether it carries native code, which runs
 * inside the process. `review` is the whole review a person reads, one
 * line each (what it contributes, its servers, programs, native code and
 * hooks, the files outside it they run); the other fields are what a
 * surface shows first.
 */
export const PluginTrustRequestSchema = RequestBaseSchema.mapFields(
  Struct.assign({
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
  }),
);
/** A request to trust an installed plugin, native code included. */
export type PluginTrustRequest = typeof PluginTrustRequestSchema.Type;

/**
 * The API-key providers a stored retry offer names. Storage owns the enum
 * (the llm catalog's `ApiKeyProviderId` must stay assignable to it, which
 * `credentialSwitch` checks where it builds an offer), so a catalog
 * change is never a silent stored format change.
 */
const ApiKeyProviderIdSchema = Schema.Literals([
  ...MODEL_PROVIDERS,
  'kimiCode',
]);

/**
 * The move onto the user's own credential that a failed model request
 * offers. It comes with the run's recorded failure, decided once from that
 * failure and the route the model was bound on; hosts render it and never
 * re-derive it from the error.
 */
export const CredentialSwitchSchema = Schema.Union([
  /** A subscription or coding-plan quota ran out: answered with the
   *  person's own key, the run declines `route` and retries on the model's
   *  own `provider` key. */
  Schema.Struct({
    kind: Schema.Literal('decline-route'),
    route: DeclinableUsageRouteSchema,
    provider: ApiKeyProviderIdSchema,
  }),
  /** The account behind the stored `provider` key is out of credit, so only
   *  a changed key can succeed. */
  Schema.Struct({
    kind: Schema.Literal('new-key'),
    provider: ApiKeyProviderIdSchema,
  }),
]);
export type CredentialSwitch = typeof CredentialSwitchSchema.Type;

export const RetryRequestSchema = Schema.Struct({
  requestId: Schema.String,
  runId: RunIdSchema,
  operation: Schema.String,
  model: Schema.optional(Schema.String),
  /** The failure as the run recorded it: its verdict, which a host words. */
  failure: ModelFailureSchema,
  /** Null when the failure offers no credential move. */
  credentialSwitch: Schema.NullOr(CredentialSwitchSchema),
});
/** A request to retry a failed model call, or to cancel it. */
export type RetryRequest = typeof RetryRequestSchema.Type;

/**
 * A delegation awaiting approval: the agent and its prompt, and, for a
 * program (`task`), the files it works over and its arguments (`options`).
 * A chat delegation has no files but its media and no arguments.
 */
export const AgentProposalSchema = BaseProposalFieldsSchema.mapFields(
  Struct.assign(TaskProposalFieldsSchema.fields),
).mapFields(
  Struct.assign({
    /** Runs a registered program over the files, not a conversation. */
    task: Schema.Boolean,
  }),
);
export type AgentProposal = typeof AgentProposalSchema.Type;

export const AgentProposalRequestSchema = AgentProposalSchema.mapFields(
  Struct.assign({ requestId: Schema.String, runId: RunIdSchema }),
);
/** A request to approve an agent the run proposes to start. */
export type AgentProposalRequest = (typeof AgentProposalRequestSchema)['Type'];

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
/** A person's answers, by question ({@link UserQuestionAnswersSchema}). */
export type UserQuestionAnswers = typeof UserQuestionAnswersSchema.Type;

export const UserQuestionRequestSchema = RequestBaseSchema.mapFields(
  Struct.assign({
    questions: Schema.Array(UserQuestionPromptSchema)
      .check(Schema.isMinLength(1))
      .check(Schema.isMaxLength(3)),
    context: Schema.optional(Schema.String),
  }),
);
/** The questions a run asks a person, one to three. */
export type UserQuestionRequest = (typeof UserQuestionRequestSchema)['Type'];

// ============================================================================
// Plan Approval
// ============================================================================

export const PlanApprovalRequestSchema = Schema.Struct({
  requestId: Schema.String,
  runId: RunIdSchema,
  plan: PlanSchema,
});
/** A request to approve the plan a run proposes. */
export type PlanApprovalRequest = (typeof PlanApprovalRequestSchema)['Type'];
