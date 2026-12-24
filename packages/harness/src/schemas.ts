/**
 * Browser-safe Effect Schemas, derived types, and pure read helpers for
 * `@texra-ai/worldline`.
 *
 * > **Guide:** Read [Live views](/api/views-and-transcripts)
 * > and [Saved runs, resume and approvals](/api/durable-protocol) for how views,
 * > runtime requests, and approval policies work.
 *
 * - **Session & run views**: [`SessionView`](#sessionview), [`RunView`](#runview),
 *   [`TranscriptView`](#transcriptview), [`PendingRequest`](#pendingrequest),
 *   and pure queries ([`acceptsFollowUp`](#acceptsfollowup),
 *   [`sessionActivity`](#sessionactivity),
 *   [`descendantRuns`](#descendantruns), [`runActionRejection`](#runactionrejection)).
 * - **Commands & approvals**: [`RuntimeCommandSchema`](#runtimecommandschema)
 *   ([`RuntimeCommand`](#runtimecommand)), [`RequestDecision`](#requestdecision),
 *   [`OutcomeSchema`](#outcomeschema), [`RequestErrorSchema`](#requesterrorschema),
 *   [`ApprovalPolicy`](#approvalpolicy), [`runBypasses`](#runbypasses).
 * - **Run configurations & outcomes**: [`AgentConfigSchema`](#agentconfigschema),
 *   [`RunEndSchema`](#runendschema), [`RunIdSchema`](#runidschema),
 *   [`StartRequestSchema`](#startrequestschema).
 * - **Settings & trace export**: [`settingsCatalog`](#settingscatalog),
 *   the harness's setting rows ([`SettingRow`](#settingrow), each a
 *   [`StateKey`](#statekey)), [`TraceDocumentSchema`](#tracedocumentschema).
 *
 * No stability promise beyond the names above: the rest is what TeXRA's own
 * views read, and it changes with them.
 */
export { PROJECT_STORE_FORMAT } from '@utils/system/appNamespace';
export type {
  AgentConfig,
  AgentConfigPayload,
} from '@shared/schemas/agentConfig';
// A run's saved record: an agent's config or a task's,
// and its JSON without the fields that do not apply to the run.
export {
  serializeFilteredConfig,
  type RunRecord,
} from '@shared/schemas/runRecords';
// The subscriptions a model call can route through, by provider id.
export {
  SUBSCRIPTION_AUTH_PROVIDERS,
  SUBSCRIPTION_ROUTES,
  isSubscriptionAuthProvider,
  subscriptionOn,
  type SubscriptionAuthProvider,
} from '@shared/model/subscriptionAuth';
// What a process knows of a subscription plan's quota.
export {
  KnownPlanUsageSchema,
  PlanUsageSchema,
  type KnownPlanUsage,
  type PlanReading,
  type PlanUsage,
} from '@shared/model/planUsage';
// Reads of a `SessionView` for a renderer: what needs a person, how busy
// the session is, where each run stands, what `acceptsFollowUp` reads.
export {
  acceptsFollowUp,
  runStatusKey,
  type RunStatusKey,
  ProjectRunSchema,
  isHeld,
  isInterrupted,
  isLive,
  isWorking,
  outcomeOf,
  turnStartedAt,
  descendantRuns,
  hasNews,
  needsUser,
  childRuns,
  sessionActivity,
  heldRuns,
  transcriptOf,
  ancestorRuns,
  inRunTree,
  rootRunOf,
  runViewOf,
  selectedRunOf,
  atRest,
  continuesAt,
  type RunSetup,
  AgentRunListingEntrySchema,
  AgentRunQuerySchema,
  takeAgentRuns,
  type AgentRunListingEntry,
  topRuns,
  type Attention,
  type PendingRequest,
  type QueuedMessage,
  type RunStanding,
  type RunView,
  type SessionTitleState,
  type SessionListing,
  type SessionView,
  type TranscriptView,
} from '@shared/session/sessionView';
// What a project still has to do with nobody asking, for a host that starts
// its process again itself.
export { pendingWork, type PendingWork } from '@shared/session/pendingWork';
// Why a run no longer takes an action its `actions` once listed.
export { runActionRejection } from '@shared/session/runActions';
// What makes the views read-only all the way down.
export type { ReadonlyDeep } from '@shared/session/readonlyDeep';
// What a session store's reads answer with: a CLI input-history row, and the
// notice of a store moved aside on open.
export type {
  InputHistoryRecord,
  SessionStoreMovedAside,
} from '@shared/session/database';
// The data shapes the public signatures name: session events and their
// owners, run facts, tool definitions and results, log and transcript
// payloads, follow-ups and requests.
export type {
  CompactionActivityData,
  CompactionActivityOutcome,
  DispatchFacts,
  DisplayRow,
  FileLocation,
  FinishedToolResult,
  HarnessInstructionKey,
  LogLevel,
  LogMessageType,
  MediaAttachmentKind,
  ModelFailure,
  ModelAvailabilityKind,
  RequestPayload,
  ProposalFileGroup,
  RequestShowErrorPayload,
  RequestShowInstructionPayload,
  ResponseCut,
  ResumeRejection,
  RunAction,
  RunId,
  RunIdentity,
  RunOutcome,
  RunPosition,
  SessionRow,
  SessionRowDraft,
  Stage,
  StreamKind,
  ToolCallLog,
  ToolCallStatus,
  ToolCard,
  ToolDefinition,
  ToolEditContent,
  ToolEditRequest,
  LineChanges,
  ToolUseLog,
} from '@shared/schemas';
// Default a schema field to a plain constant when it decodes from an absent
// or `undefined` value, without the `Effect.succeed` ceremony.
export { decodingDefault, decodingDefaultType } from '@shared/schemas';
// The approval policy: its values, default and tolerant parse.
export {
  APPROVAL_POLICIES,
  APPROVAL_POLICY_DEFAULT,
  parseApprovalPolicy,
  type ApprovalPolicy,
} from '@shared/approvalPolicy';
// The approvals a run may skip, and how a run's own and inherited grants
// resolve against the policy.
export {
  APPROVAL_BYPASS_KINDS,
  runBypasses,
  type ApprovalBypassKind,
  type LaunchApproval,
  type ApprovalGrants,
  type ApprovalGrantSource,
} from '@shared/approvalBypassKind';
// A request a host sends a session, the outcome or the error class it is
// answered with, and a run's start as data.
export {
  Cancelled,
  OutcomeSchema,
  Rejected,
  RequestErrorSchema,
  RunActive,
  Unavailable,
  RuntimeCommandSchema,
  StartRequestSchema,
  type RequestError,
  type RuntimeCommand,
} from '@shared/session/runtimeRequest';
// What a session's store reads answer with: each member of
// `Session.records`, a page of messages and what `Session.deleteRuns` did.
export {
  RUN_RECORDS,
  RunReferenceSchema,
  SelectedRunSchema,
  MessagePageQuerySchema,
  MessagePageSchema,
  RunDeletionSchema,
} from '@shared/session/storeReads';
// A model's display name, and a selection's with its effort and mode.
export {
  getModelLabel,
  modelSelectionLabel,
  REASONING_LEVEL_LABELS,
  REASONING_MODE_LABELS,
} from '@shared/model/modelLabel';
// Error messages.
export {
  causeChain,
  ensureError,
  formatError,
  toErrorMessage,
} from '@utils/errors/errorMessage';
// One node of a stored conversation, as `records.readConversation(runId)`
// answers it and an export's format reads it.
export type { ExportNode } from '@shared/schemas/exportNode';
// A trace event by its row type: the members of the root's `AgentEvent`.
export type { TraceRow } from '@shared/session/agentEvent';
// An exported run, as a static viewer parses it back.
export {
  readTraceFacts,
  TraceDocumentSchema,
  TraceMissingSchema,
  type TraceDocument,
} from '@shared/schemas/traceDocument';
// Path basics that hold in a browser: forward slashes, a path's base name,
// its base name without the extension, a case-free extension check, and
// the path a `file:` URL names.
export {
  filePathOfFileUrl,
  getBasename,
  getFileStem,
  hasExtension,
  normalizeFilePath,
} from '@utils/core/pathBasics';
// The setting rows a `ConfigProvider` resolves against (its `catalog`): the
// harness's own, which an app reads and writes through `Settings` and places
// in its settings UIs (a webview included), and the catalog an app builds
// from them and its own rows.
export {
  AGENT_SKILLS_ENABLED_SETTING,
  APPROVAL_POLICY_SETTING,
  CHILD_RUN_CONCURRENCY_BUDGET_SETTING,
  DISABLED_SKILL_SOURCES_SETTING,
  DISABLED_SKILLS_SETTING,
  GIT_AUTHOR_EMAIL_SETTING,
  GIT_AUTHOR_NAME_SETTING,
  GIT_MARK_COMMITS_SETTING,
  GOOGLE_INTERACTIONS_SERVER_STATE_SETTING,
  HELPER_MODEL_SETTING,
  MEMORY_ENABLED_SETTING,
  MODEL_COMPACTION_THRESHOLD_SETTING,
  MODEL_RETRY_AT_RESET_SETTING,
  MODEL_RETRY_MAX_ATTEMPTS_SETTING,
  OPENAI_FAST_TIER_SETTING,
  PLAN_SETTINGS,
  MAX_IMAGE_DIMENSION_SETTING,
  SAVE_MODEL_IO_SETTING,
  settingsCatalog,
  SUGGEST_FOLLOW_UPS_SETTING,
  WEBSOCKET_OPENAI_SETTING,
  type HarnessRowKey,
  type SettingChoiceCopy,
  settingName,
  type SettingRow,
  type SettingsCatalog,
  type StateKey,
} from '@shared/state/stateSettings';
// Where a `ConfigProvider` (`./plugins`) writes.
export type { ConfigTarget } from '@shared/config/settings';
// The providers' custom-endpoint and China-region rows, and a provider's
// own, if it has them.
export {
  DASHSCOPE_REGION_SETTING,
  GLM_REGION_SETTING,
  MINIMAX_REGION_SETTING,
  MOONSHOT_REGION_SETTING,
  PROVIDER_ENDPOINT_SETTINGS,
  providerEndpointSetting,
  providerRegionSetting,
} from '@shared/state/providerSettings';

// Text primitives: grapheme-safe truncation (plain, whitespace-collapsed, or
// at the preview width), a clipped list, a text's content lines and their
// count, and
// control characters stripped so untrusted text cannot inject terminal
// escapes.
export {
  collapseWhitespace,
  countLines,
  DETAIL_SEPARATOR,
  fencedBlock,
  firstSentence,
  formatCount,
  FACT_SEPARATOR,
  formatClippedList,
  formatCompactDuration,
  formatBytes,
  formatCompactTokenCount,
  formatCostUsd,
  formatResultCount,
  formatUtcSecond,
  formatWordList,
  joinFacts,
  pluralize,
  previewLabel,
  splitContentLines,
  stripControlCharacters,
  truncateSummary,
  truncateWithEllipsis,
} from '@utils/text/stringUtils';
// The last characters of a growing text, cut between characters; a text's
// first characters and the note of how many a cut left out.
export { appendTail, headExcerpt } from '@utils/text/appendTail';
// How a host that prints log entries as text words one: its line and what
// it carries beyond it.
export { entryDetail, entryLine } from '@logger/logSink';
// A model call's failure as a run records it (its verdict) in words, with an
// app's own names for the plans in them; a run end's words; and the used-up
// plan a failure names.
export {
  describeRejection,
  modelFailureText,
  modelFailureWords,
  runEndErrorMessage,
  usedUpPlanOf,
  type FailureNames,
  type RunEndError,
} from '@shared/schemas';
// Escaping for an XML or HTML attribute value and for element text.
export { escapeAttr, escapeText } from '@shared/utils/xmlEscape';
// A schema failure as one dotted field path and message per leaf issue.
export {
  formatIssuesForDiagnostics,
  type FormattedIssue,
} from '@shared/schemas';

// Agents, request payloads, harness setting keys, skills, and run outputs.
export {
  ACTIVATED_SKILLS_MAX,
  type ActiveSkillSourceScope,
  ActiveSkillSourceScopeSchema,
  AgentConfigSchema,
  type AgentProposalRequest,
  type BashRequest,
  type ContextStateData,
  // One hunk of an applied edit, which a host request carries back.
  type DiffHunk,
  DiffHunkSchema,
  // A fresh run id, for a caller that names a run before a session launches it.
  generateRunId,
  formatHunkLines,
  getProposalFileGroups,
  proposalOptionFlags,
  InstalledPluginSchema,
  pluginSourceText,
  shortPluginId,
  HARNESS_INSTRUCTION_KEY,
  isEmptyUsage,
  isModelOptionAvailable,
  isRunId,
  isPlainAgentIdentity,
  programOf,
  LaunchNoticeSchema,
  NonNegativeIntSchema,
  PositiveIntSchema,
  OneBasedLineSchema,
  listingTypeOf,
  type McpToolOutput,
  MESSAGE_TYPES,
  MODEL_AVAILABILITY_STATUS,
  ModelAvailabilityKindSchema,
  FileFieldsSchema,
  type PluginTrustRequest,
  type RequestKind,
  type ToolCallRequest,
  // Who answers a request: a person, or the run grant that answers it.
  type AnsweredBy,
  type ProposalFileFields,
  type FactName,
  replayInputs,
  type RequestDecision,
  RequestShowErrorPayloadSchema,
  RUN_OUTCOME,
  RunEndSchema,
  externalAgentOf,
  runIdentityName,
  isChildRun,
  runNoun,
  NESTED_NOUNS,
  RunIdSchema,
  type ProcessExit,
  type RunFileEntry,
  SkillDisplayIssueSchema,
  type SkillDisplayItem,
  SkillDisplayItemSchema,
  SkillNameSchema,
  type StoredMedia,
  StoredMediaSchema,
  sumUsageStats,
  type TokenUsageStats,
  type UsageRoute,
  type UserQuestionAnswers,
  type UserQuestionRequest,
  type UserQuestionPrompt,
  ToolDependencyStatusSchema,
  type ToolDependencyStatus,
  // The run grant a request offers: the one that answers it, which every
  // surface renders.
  offeredGrant,
} from '@shared/schemas';
