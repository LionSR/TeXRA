/**
 * The plugin authoring surface for `@texra-ai/worldline`: what a tool or a
 * plugin is written with. The built-in plugins are
 * [`@texra-ai/worldline/builtins`](./builtins).
 *
 * > **Guide:** Read [Tools, plugins and scripts](/api/plugins-and-codemode) for
 * > how to author tools and plugins, how step-pinned catalogs work, and how the
 * > `script` (Codemode) sandbox runs.
 *
 * ### Key exports by role
 *
 * - **Plugin & tool authoring**: [`defineTool`](#definetool),
 *   [`definePlugin`](#defineplugin) and the
 *   [`Plugin`](#plugin) it returns (what a plugin package declares it exports),
 *   [`executed`](#executed), [`errorResult`](#errorresult),
 *   [`ToolError`](#toolerror), [`nullishWithDefault`](#nullishwithdefault),
 *   [`optionalInput`](#optionalinput),
 *   [`resolveToolPath`](#resolvetoolpath), and file-edit approval helpers
 *   ([`requestToolEditApproval`](#requesttooleditapproval),
 *   [`approvedWriteConflict`](#approvedwriteconflict)).
 * - **Native plugins**: an installed plugin folder's `harness.mjs` is a
 *   module whose default export ([`NativeEntryModule`](#nativeentrymodule))
 *   receives this surface and the host's `effect` modules
 *   ([`NativePluginHost`](#nativepluginhost)) and returns a [`Plugin`](#plugin).
 *   The process loads enabled, trusted modules once, when a launch or step
 *   first reads the plugin table. Cancelling that read leaves the load
 *   running. Restart the process to apply later changes, even when you
 *   disable a module.
 * - **Runtime callbacks inside a tool**: the run id, lifetime, approval policy and user questions on
 *   [`ToolContext`](#toolcontext) and child process launches through
 *   [`launchProcessChild`](#launchprocesschild).
 * - **Settings, stores & signals**: [`Settings`](#settings) over a
 *   [`ConfigProvider`](#configprovider) and a [`StateStore`](#statestore)
 *   (failing with [`StateReadFailed`](#statereadfailed),
 *   [`StateValueInvalid`](#statevalueinvalid),
 *   [`StateWriteFailed`](#statewritefailed) or
 *   [`ConfigWriteFailed`](#configwritefailed)), and the process services a
 *   plugin layer may read ([`AppState`](#appstate),
 *   [`GlobalValues`](#globalvalues), [`ToolCatalog`](#toolcatalog),
 *   [`AppSignals`](#appsignals)).
 * - **Lifetimes, prompt sections & durable rows**:
 *   [`PromptSection`](#promptsection),
 *   [`ProcessPluginLayer`](#processpluginlayer),
 *   [`SessionPluginLayer`](#sessionpluginlayer), [`PluginHold`](#pluginhold),
 *   [`FactKind`](#factkind), and [`Program`](#program).
 *
 * No stability promise beyond the names above: the rest is what TeXRA's own
 * plugins use, and it changes with them.
 */
// A native plugin's entry is handed this module at run time as
// `harness.plugins` (`effect/nativePluginHost.ts`), so a plugin loaded from a
// folder runs on this process's own harness and `effect`.
export {
  definePlugin,
  type FactKind,
  type FactKinds,
  type Plugin,
  type PluginDefinition,
} from '@tools/plugins';
export {
  PluginHold,
  ToolCatalog,
  type ToolCatalogShape,
  ToolRegistry,
  type NativePlugin,
  type Program,
  type PluginLayerServices,
  type ProcessPluginLayer,
  type PromptSection,
  type SessionPluginLayer,
  type ToolTable,
} from '@tools/toolTable';
// A tool: defined once, passed to a run as `start({ runTools })` or listed by
// a plugin, and the result its body answers with.
export {
  defineTool,
  type DefinedTool,
  type DefineToolOptions,
} from '@tools/core/definition';
export type { ITool } from '@tools/core/ToolTypes';
export type { ToolResult } from '@shared/schemas';
// The call, its workspace and user input.
export {
  ToolContext,
  type ToolContextShape,
  type ToolEnv,
  type RequiresApproval,
} from '@tools/core/ToolTypes';
export { errorResult, executed, type ToolAnswer } from '@tools/core/result';
// Asking the person for an edit, and the write of the approved content (a
// conflict is the value, not a failure).
export {
  requestToolEditApproval,
  type ToolEditApprovalResult,
  type ToolEditProposal,
} from '@builtins/approval/toolEditApproval';
export {
  approvedWriteConflict,
  type ApprovedEditConflictError,
} from '@builtins/approval/approvedWrite';
// The diff engine behind every edit card's counts and diff body: a change's
// unified-diff hunks, their line counts, and the warning a diff that ran
// past its bound logs.
export {
  buildDiffHunks,
  countLineChanges,
  reportDiffTimeout,
  undoHunks,
  type DiffHunks,
  type Hunk,
} from '@builtins/unifiedDiff';
// JSON-RPC 2.0 over a child process's stdio, in a language server's framing.
export {
  connectJsonRpcProcess,
  type JsonRpcConnection,
  type JsonRpcConnectionDisposed,
  type JsonRpcConnectionOptions,
  type JsonRpcProcessOptions,
  type JsonRpcRequestError,
} from '@tools/jsonRpc';
// What a request of each kind is answered with, and the two ways any
// request is declined.
export type { DecisionOf, DeclineDecision } from '@shared/schemas';
export { asToolError, ToolError } from '@shared/schemas';
export {
  describedString,
  nullishWithDefault,
  optionalInput,
} from '@tools/core/inputSchema';
export {
  resolveToolPath,
  type ToolPathCall,
  type ToolPathResolution,
} from '@tools/pathResolution';
// An agent's memory folders, for a host that opens them outside a run.
export { memoryFolders, type MemoryFolder } from '@agent/memory/memoryLayout';
export type { PluginToolServices } from '@tools/toolServices';
// What a tool body and a plugin layer read beyond their call: catalog
// settings against the caller's stores, the process's secrets and app
// signals, and the log channel its entries name.
// Settings, the config and state store ports they are read and written
// through (a `WorkspaceRoots` carries them), and those ports' failures.
export {
  ConfigWriteFailed,
  Settings,
  StateReadFailed,
  StateValueInvalid,
  StateWriteFailed,
  type ConfigProvider,
  type SettingsStores,
  type StateStore,
} from '@shared/config/settings';
export { Secrets } from '@platform/secrets';
export {
  AppSignals,
  emitAppSignal,
  type AppSignal,
  type AppSignalEvent,
  type AppSignalPayloads,
} from '@platform/appSignals';
// The process services a plugin's layer may read: the app's state store,
// the per-project settings stores, the global root's current values with
// each family a host or plugin declares (`ValueFamily`), and the tool
// catalog (enabled built-ins, plugin services and switches) with the
// context it hands a plugin.
export { AppState, type AppStateStore } from '@platform/interfaces';
export {
  GlobalValues,
  StateStores,
  type PluginContext,
} from '@platform/processRuntime';
export type { ValueFamily, ValuesChange } from '@shared/session/valueFamily';
export type { CurrentValues } from '@shared/session/database';
export { logFailure, withLogChannel } from '@logger/effectLog';
// One exclusive lane per key, for work that must run one at a time per key
// (one build per project, one edit per file), and the one lane every writer
// of a file shares with the harness's approved edits.
export {
  withPerKeyLane,
  type PerKeyLane,
  type PerKeyLanes,
} from '@utils/core/perKeyQueue';
export { withFileWriteLane } from '@utils/files/fileWriteLane';
export { SESSION_CLOSE_DEADLINE_MS } from '@agent/runtime/sessionEventsLayer';
// What `launchProcessChild` launches: an external process's child, with the one
// turn it runs; and an agent a plugin registers to answer a task itself
// (`Plugin.externalAgents`), whose turns are the same.
export {
  launchProcessChild,
  type ProcessChildLaunch,
} from '@agent/runtime/processRun';
export type {
  AgentQuota,
  ExternalAgent,
  ExternalTurn,
  ProcessReport,
  ProcessTurn,
} from '@tools/externalAgent';
// What a process child's turn delivers to its parent, typed.
export type { ChildRunDelivery } from '@shared/schemas';
// A process turn's trace and the cards it can open.
export type { AgentTrace, ToolCardHandle } from '@shared/session/agentTrace';
export type { LogOptions } from '@shared/schemas/logPayload';
export type { ProcessOutputStream } from '@shared/schemas/traceEvent';
// A run's status and kind as a model reads them, for a tool that tells a
// model of runs.
export {
  formatRunStatus,
  runDisplayCategory,
  type RunDisplayCategory,
} from '@builtins/executionFormatters';
// A run's directory under a storage root.
export { runDirUnder } from '@common/storage/storageLayout';
// A path's `FileLocation` against the workspace root a caller holds: workspace
// or external.
export { pathToLocationIn } from '@common/storage/fileLocation';
export { HostCapabilities } from '@agent/runtime/agentToolResolution';
// The randomized exponential backoff `Schedule` the harness's fetches retry on,
// and the helper that ceilings an inner backoff `Schedule` at a fixed delay.
export {
  cappedBackoff,
  randomizedExponentialBackoff,
} from '@utils/core/backoffSchedule';
// A tool's requests: which HTTP statuses are worth retrying, the
// transient-failure retry (each attempt under a deadline), and the scoped
// client an attempt's scope aborts.
export {
  isTransientHttpStatus,
  retryTransientFetch,
  type RetryTransientFetchOptions,
  scopedOkClient,
} from '@tools/timeouts';
// What a native plugin's entry module (`harness.mjs`) is: its default
// export, and what the harness calls it with.
export type {
  NativeEntryModule,
  NativePluginHost,
} from './effect/nativePluginHost.js';
