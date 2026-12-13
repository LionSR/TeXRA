/**
 * Browser-safe transcript row projections and cross-process view
 * synchronization for UI renderers (CLI TUI, VS Code webviews, desktop
 * renderer, and static trace viewer).
 *
 * > **Guide:** Read [Views, Transcripts & Renderers](/api/views-and-transcripts)
 * > for how `SessionView`, `RemoteSessionView`, and `TranscriptRow` fit
 * > together, with end-to-end rendering examples.
 *
 * ### Key exports by role
 *
 * - **Cross-process view synchronization**: [`RemoteSessionView`](#remotesessionview)
 *   and [`SessionInputs`](#sessioninputs) keep a renderer's `SessionView` in
 *   sync across an IPC or message transport using ordered event batches
 *   ([`CommitOrdinalSchema`](#commitordinalschema)), the other inputs a
 *   transport serves ([`SessionViewInputSchema`](#sessionviewinputschema)), and
 *   transcript subscriptions
 *   ([`TranscriptSubscriptionSchema`](#transcriptsubscriptionschema)).
 * - **Transcript row union**: [`TranscriptRow`](#transcriptrow) (with shared
 *   fields on [`TranscriptRowBase`](#transcriptrowbase)) discriminates on
 *   `kind` across [`UserRow`](#userrow),
 *   [`StreamingTextRow`](#streamingtextrow), [`ToolRow`](#toolrow),
 *   [`CompactionActivityRow`](#compactionactivityrow),
 *   [`ContextManagementRow`](#contextmanagementrow),
 *   [`WebSearchRow`](#websearchrow), [`ErrorRow`](#errorrow),
 *   [`LogRow`](#logrow), and
 *   [`ProgressStatusRow`](#progressstatusrow).
 * - **Structured tool cards**: [`ToolRowModel`](#toolrowmodel) and
 *   [`ToolSection`](#toolsection) (`ToolStatusSection`, `ToolBadgesSection`,
 *   `ToolDiffSection`, `ToolCodeSection`, `ToolTextSection`, `ToolFileSection`,
 *   `ToolFileListSection`, `ToolFileGroupsSection`) structure tool inputs and
 *   outputs without custom per-tool UI parsing.
 * - **Text budgets & headlines**: [`rowHeadline`](#rowheadline),
 *   [`transcriptText`](#transcripttext), [`elideText`](#elidetext),
 *   [`paintsNothing`](#paintsnothing), and
 *   [`TextBudget`](#textbudget) format and truncate row text for terminal and
 *   compact UIs.
 */
// What a renderer paints a session's transcript from, browser-safe like
// `./schemas`: the view built from a transport, the rows a `TranscriptView`
// (`./schemas`) holds, and the projections every host derives from them.

// A session's view across a process boundary: built from the inputs the
// caller's transport serves.
export {
  makeSessionViewUpdater,
  type SessionViewUpdater,
} from '@shared/session/sessionViewUpdate';
export { RemoteSessionView } from '@shared/session/sessionViewService';
export type {
  SubscribeTranscripts,
  TranscriptInterest,
} from '@shared/session/sessionViewAccess';
export { SessionInputs } from '@shared/session/sessionInputs';
export {
  CommitOrdinalSchema,
  DisplayRowSchema,
  SessionSubscriptionSchema,
  SessionViewInputSchema,
  TranscriptSubscriptionSchema,
  type CommitOrdinal,
  type SessionSubscription,
  type SessionViewInput,
  type TranscriptSubscription,
} from '@shared/schemas';
// The runtime a view is built on: fork failures reported, and the redacting
// log sink in place of the console logger.
export {
  viewDiagnosticsLayer,
  withForkFailureReporting,
} from '@platform/processRuntime';

// The rows: one kind each, the headline a row is listed by, and the
// untruncated text a host elides to fit.
export { rowHeadline } from '@shared/transcript/transcriptRow';
export type {
  CompactionActivityRow,
  ContextManagementRow,
  ErrorDetailKey,
  ErrorRow,
  ErrorRowDetail,
  LogRow,
  MessageSender,
  ProgressStatusRow,
  StatItem,
  StreamingTextRow,
  ToolRow,
  TranscriptRow,
  TranscriptRowBase,
  TranscriptRowKind,
  UserRow,
  WebSearchRow,
} from '@shared/transcript/transcriptRow';
export {
  elideText,
  paintsNothing,
  transcriptText,
  type ElidedText,
  type PayloadLanguage,
  type TextBudget,
  type TranscriptText,
} from '@shared/transcript/transcriptText';
// A tool row's sections, and how a tool's name reads: its kind, its
// display key, and an MCP call's server and tool.
export type {
  ToolBadgesSection,
  ToolCodeSection,
  ToolDiffSection,
  ToolFileGroupsSection,
  ToolFileListSection,
  ToolFileNamespace,
  ToolFileSection,
  ToolIdentifierSection,
  ToolRowModel,
  ToolRowOutput,
  ToolRowStatus,
  ToolSection,
  ToolSectionBase,
  ToolSectionFile,
  ToolStatusSection,
  ToolTextSection,
} from '@shared/transcript/toolRowModel';
export type { ToolDisplayKind } from '@shared/tools/toolKind';
export {
  buildMcpToolName,
  normalizeToolName,
} from '@shared/tools/toolDisplayName';
// A script's stages and calls, the children a dispatch card lists, and
// which calls start a child run.
export {
  childRunOf,
  dispatchedChildren,
  isScriptCall,
  scriptStages,
  type ScriptCallStatus,
  type ScriptCallView,
  type ScriptSectionView,
  type ScriptStageView,
} from '@shared/transcript/scriptStage';
// A transcript's stages with their rows, among its other rows.
export {
  transcriptTimeline,
  type TimelineEntry,
} from '@shared/transcript/transcriptTimeline';
// Run lists' order, and a compaction's status.
export { compareByNewestCreationTime } from '@shared/runs/runOrdering';
export type {
  CompactionActivityBlock,
  CompactionActivityStatus,
} from '@shared/runs/compactionActivityProjection';
