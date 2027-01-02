/**
 * Node.js platform implementation and host building blocks for
 * `@texra-ai/worldline`.
 *
 * > **Guide:** Read [Worldline](/worldline) for a minimal Node.js
 * > embedding example using `nodePlatform` and `Sessions.layer`.
 *
 * ### Key exports by role
 *
 * - **Default SDK platform**: [`nodePlatform`](#nodeplatform) and
 *   [`NodePlatformOptions`](#nodeplatformoptions) build an `AgentPlatform` from
 *   `storageDir`, `workspaceDir`, and `settings`.
 * - **Workspace roots & paths**:
 *   [`nodeWorkspaceRoots`](#nodeworkspaceroots),
 *   [`canonicalizeWorkspaceRoot`](#canonicalizeworkspaceroot),
 *   [`workspaceRelativePath`](#workspacerelativepath),
 *   [`resolveGlobalStoragePath`](#resolveglobalstoragepath), and
 *   [`resolveWorkspaceStoragePath`](#resolveworkspacestoragepath).
 * - **The global SQLite store**: [`GlobalDatabase`](#globaldatabase).
 * - **Commands & atomic file I/O**:
 *   [`executeCommand`](#executecommand),
 *   [`executeOutsideProject`](#executeoutsideproject),
 *   [`probeVersion`](#probeversion),
 *   [`readNormalizedFile`](#readnormalizedfile), and a workspace text
 *   file's [`readEditorText`](#readeditortext) and
 *   [`writeEditorText`](#writeeditortext).
 * - **Diagnostics**: [`setLogSink`](#setlogsink) and [`LogSink`](#logsink)
 *   name where the log entries go, and
 *   [`effectDiagnosticsLayer`](#effectdiagnosticslayer) at which level.
 *
 * No stability promise beyond the names above: the rest is what TeXRA's own
 * hosts share, and it changes with them.
 */
// The default platform of an SDK embedder.
export {
  nodePlatform,
  type NodePlatformOptions,
} from '@platform/defaults/nodePlatform';

// The Node building blocks `nodePlatform` is made of, for a host that
// composes its own platform: workspace roots over Node, the Node services a
// process serves (the file system, paths and a supervised child-process
// spawner), the canonical spelling of a workspace path, a path's
// workspace-relative form, and the storage layout under a root.
export {
  nodeWorkspaceRoots,
  type NodeWorkspaceRootsInit,
} from '@platform/defaults/nodeHost';
export { nodePlatformServices } from '@platform/defaults/nodeServices';
// The global root's SQLite handle, and the bound its input history keeps. The project stores stay beneath the session composition.
export { GlobalDatabase, INPUT_HISTORY_LIMIT } from '@shared/session/database';
export {
  canonicalizeWorkspaceRoot,
  relativeToRoot,
} from '@utils/system/nodeWorkspace';
export { workspaceRelativePath } from '@utils/files/workspaceFS';
// Path identity and containment under this platform's path rules.
export {
  isPathWithin,
  isSamePath,
  isStrictlyWithin,
} from '@utils/core/pathCore';
export {
  resolveGlobalStoragePath,
  resolveWorkspaceStoragePath,
} from '@platform/defaults/workspaceStorage';
// Running a program on this machine: run it, in the project or outside it,
// probe a tool's version, and keep the end of a long-lived child's stderr.
export {
  executeCommand,
  executeOutsideProject,
  keepStderrTail,
  probeVersion,
  type Command,
  type CommandOutput,
  type ExecEnd,
  type ExecResult,
  type ExecuteCommandBaseOptions,
} from '@utils/system/execUtils';
export { MachineEnvironmentReady } from '@utils/system/nodeWorkspace';
export { installProcessHttpDispatcher } from '@platform/defaults/longRunningModelTransport';
// The PATH any other child gets, extended with the directories an app adds;
// the home directory, logged at warn where none resolves, and another agent
// tool's home folder under it; and whether a process id is running.
export {
  agentHome,
  CommandDirs,
  commandPath,
  existsAtAbsolute,
  homeDirectory,
  HomeDirectoryUnresolved,
  IS_WINDOWS,
  processRunning,
  readHomeDirectory,
  whichOnExtendedPath,
  withCommandDirs,
} from '@utils/system/platformPaths';
// Whether this process runs inside Windows Subsystem for Linux.
export { default as isWsl } from 'is-wsl';
// The embedding app's name for what the harness persists and reads from the
// environment: the settings catalog's namespace, as the process serves it.
export { AppNamespace } from '@utils/system/appNamespace';
// The process environment as the harness reads it: a flag (any value but
// unset, empty, `0`, `false`, `no` or `off` is on); the environment a child
// starts from, and the one an agent CLI does (with the project's `.env`, and
// no provider key but the one it authenticates with); and the person's shell.
export {
  envFlag,
  inheritedEnv,
  inheritedProjectEnv,
  userShell,
} from '@utils/system/envFlags';
// git: the reads of a repository, under one timeout and never failing, and
// the one runner of a command that changes something, under the machine git
// environment (no helper-invoking key, no terminal prompt).
export { machineGit } from '@utils/system/git';
// The file reads `FileSystem` has no form for: crash-safe replace, existence
// with a path under a file read as absent, text with a leading BOM kept and
// line endings normalized and written back in the file's own line endings, a listing that types each entry from its dirent
// and drops one it cannot type, an entry's own (lstat) type, and the
// failures a probe reads as absent (`NotFound`, or a parent that is a file)
// or a walk reads as an entry that went away (`listedEntryGone`).
export {
  readDirectoryTyped,
  readEditorText,
  readNormalizedFile,
  writeEditorText,
  type EditorText,
} from '@utils/files/fsDurability';
export {
  meansAbsent,
  entryTypeIn,
  listedEntryGone,
  pathExists,
  statIfPresent,
} from '@utils/files/fsEntryExists';
// A best-effort sweep: remove each path, log what could not go, and name
// what went.
export { removeBestEffort } from '@utils/files/removeBestEffort';
// The harness's log path as Effect diagnostics (its logger over the installed
// sink, the minimum level, a bounded tracer), for a host program that runs
// outside its process runtime: before it is built, or after it is gone.
export { effectDiagnosticsLayer } from '@logger/effectDiagnostics';
// The harness's log output: where its entries go (the console until a sink
// is set) and a line written straight to the sink; how an entry reads as
// text is on `./schemas`.
export {
  logEntrySeverity,
  setLogSink,
  writeLogLine,
  type LogEntry,
  type LogSink,
} from '@logger/logSink';
// The three configuration stores and the value a project may supply.
export {
  JsonConfigProvider,
  projectValue,
  type ConfigStore,
  type JsonConfigProviderOptions,
} from '@platform/defaults/jsonConfigProvider';
// The credential store every host keeps under its storage root, and the
// file-backed JSON store a host's configuration files open as, with the
// Node file services both write through.
export { FileSecrets, secretsDirectory } from '@platform/defaults/fileSecrets';
export { JsonFileFailed, JsonStore } from '@platform/defaults/jsonStore';
export { nodeFileServices } from '@utils/files/fsDurability';
