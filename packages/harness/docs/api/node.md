# `@texra-ai/worldline/node`

<!-- Generated from `packages/harness/src/node.ts` by `npm run docgen`; do not edit. -->

Node.js platform implementation and host building blocks for
`@texra-ai/worldline`.

> **Guide:** Read [Philosophy & Architecture](/api/) for a minimal Node.js
> embedding example using `nodePlatform` and `Sessions.layer`.

### Key exports by role

- **Default SDK platform**: [`nodePlatform`](#nodeplatform) and
  [`NodePlatformOptions`](#nodeplatformoptions) build an `AgentPlatform` from
  `storageDir`, `workspaceDir`, and `settings`.
- **Workspace roots & paths**:
  [`openNodeWorkspaceRoots`](#opennodeworkspaceroots),
  [`canonicalizeWorkspaceRoot`](#canonicalizeworkspacepath),
  [`workspaceRelativePath`](#workspacerelativepath),
  [`resolveGlobalStoragePath`](#resolveglobalstoragepath), and
  [`resolveWorkspaceStoragePath`](#resolveworkspacestoragepath).
- **The global SQLite store**: [`GlobalDatabase`](#globaldatabase).
- **Commands & atomic file I/O**:
  [`executeCommand`](#executecommand),
  [`executeOutsideProject`](#executeoutsideproject),
  [`probeVersion`](#probeversion),
  [`writeFileAtomic`](#writefileatomic),
  [`readNormalizedFile`](#readnormalizedfile), and a workspace text
  file's [`readEditorText`](#readeditortext) and
  [`writeEditorText`](#writeeditortext).
- **Diagnostics**: [`setLogSink`](#setlogsink) and [`LogSink`](#logsink)
  name where the log entries go, and
  [`effectDiagnosticsLayer`](#effectdiagnosticslayer) at which level.

## AppNamespace

The settings catalog's namespace, as the process serves it.

```ts
class AppNamespace extends Context.Service<AppNamespace, string>()(
  '@texra-ai/worldline/AppNamespace',
)
```

## approvalPolicyEnv

The variable a person's own invocation requests an approval policy
with (`<NAMESPACE>_APPROVAL_POLICY`); never a project's `.env`, and never
a nested process's.

```ts
const approvalPolicyEnv: (namespace: string) => string
```

## canonicalizeWorkspaceRoot

Resolve one physical workspace identity for storage and host adapters.
Missing trailing segments keep their spelling (see `canonicalizePath`). A
permission error is tolerated on purpose: a workspace under an unreadable
ancestor still opens, keyed by its resolved spelling. Every other failure
propagates.

```ts
function canonicalizeWorkspaceRoot(workspaceRoot: string): string
```

## CommandDirs

The directories an app adds to the PATH a command runs and resolves on:
the package-manager and tool installs a GUI-launched process may lack.
Absent, none.

```ts
const CommandDirs: Reference<() => readonly string[]>
```

## commandPath

The PATH a command lookup searches: the process's, extended with
`appDirs` (`CommandDirs`). A child runs on `inheritedEnv`'s PATH, where
a project's `.env` PATH comes first.

```ts
const commandPath: (appDirs: readonly string[]) => string
```

## ConfigStore

The store surface one config target needs. `JsonStore` satisfies it; so does
the in-memory twin behind `MemoryConfigProvider`, which is why the
layered-resolution rule below has exactly one implementation.

`set` is the store's own Effect write, named as the secret and state stores
name theirs. It carries no requirements and no injected runner: a store that
needs host services (the JSON one wants the filesystem) provides them for
the effect itself, so this port's members compose into any caller's program.

```ts
interface ConfigStore {
  get(key: string): unknown;
  set(key: string, value: unknown): Effect.Effect<void, Error>;
}
```

## currentBranch

The checked-out branch, or null when HEAD is detached or unreadable.

```ts
function currentBranch(
  cwd: string,
): Effect.Effect<string | null, never, ChildProcessSpawner>
```

## EditorText

A text file as an editor holds it: `text` has every line ending as LF and
keeps a leading BOM, and `crlf` says whether most of the file's line
endings are CRLF, which {@link writeEditorText} then writes for every line.

```ts
interface EditorText {
  readonly text: string;
  readonly crlf: boolean;
}
```

## effectDiagnosticsLayer

Local diagnostics for a process runtime, at the emission threshold the
composition root chose. No exporter or retained collection is installed;
callers can still provide their own Tracer on an individual Effect.

The threshold comes from facts that cannot change mid-process: the surface
kind (the extension's `LogOutputChannel` filters for itself, so it takes
`Trace`; the desktop's rotated log file takes `Debug`) or a CLI flag
(`--quiet` / `--verbose`). A live user setting must never be routed here:
the reference is fiberCached and read before any logger runs, so it would
freeze the setting for a whole session.

```ts
const effectDiagnosticsLayer: (minimumLogLevel: LogLevel) => Layer<never, never, never>
```

## entryTypeIn

The entry's own type at `target`, or `undefined` when nothing is there, with
lstat semantics: a link reports as itself rather than as what it points at,
and a dangling one still names an entry.

One `lstat`, so a dangling or circular link is still an entry. Only
absence ({@link meansAbsent}, `ENOTDIR` included) is recovered; every other
failure propagates, so an unreadable entry is never read as a missing one.

The caller passes the filesystem it probes with, so a rooted view answers
for the paths inside its root and the process filesystem answers for the
rest.

```ts
const entryTypeIn: (fs: FileSystem, target: string) => Effect<Type | undefined, PlatformError, never>
```

## envFlag

Whether `name` is set to something that means "on" (see
`isEnvFlagValueOn`): in the process environment, read through the ambient
`ConfigProvider`, or in `env` when the caller holds one (the environment a
run read).

```ts
const envFlag: (name: string, env?: Readonly<Record<string, string | undefined>> | undefined) => Effect<boolean, never, never>
```

## envVar

One variable; unset and `''` both read as undefined.

```ts
const envVar: (name: string) => Effect<string | undefined, never, never>
```

## ExecEnd

How a command ended.

```ts
type ExecEnd =
  | { readonly _tag: 'Exited'; readonly code: number }
  | { readonly _tag: 'TimedOut' }
  | { readonly _tag: 'LimitExceeded'; readonly stream: 'stdout' | 'stderr' }
  /** It could not start: no cwd, a missing program, a refused spawn. */
  | { readonly _tag: 'NotStarted' }
  /** It started but has no exit code of its own: it died by a signal, or
   *  its output could not be read. `stderr` says which. */
  | { readonly _tag: 'NoExit' };
```

## ExecResult

What `executeCommand` answers.

```ts
interface ExecResult {
  /** It exited with code 0. */
  readonly success: boolean;
  /** Empty or whitespace-only output is normalized to the empty string. */
  readonly stdout: string;
  /** Normalized as `stdout` is. */
  readonly stderr: string;
  readonly end: ExecEnd;
}
```

## executeCommand

Execute an external command in `cwd` with the workspace env, over the
process's `ChildProcessSpawner`. Its lines take the caller's log channel.

Never fails: how the command ended (an exit code, a timeout, a max-buffer
trip, no start at all, or no exit of its own: a signal or an unreadable
stream) is the {@link ExecResult}'s `end`.

The process lives exactly as long as this call's scope. A deadline, an
output-limit trip or an interrupted fiber closes that scope, and
that is the whole teardown: SIGTERM to the process (its group when it has
one), SIGKILL after five seconds, and a join on its exit. A command that
ends by itself gets the same release, so jobs its shell backgrounded end
with it. The array form runs in our process group unless
`killProcessTree` asks for its own; on POSIX the string form runs its shell
in its own group, on a lifeline that ends the group if this process dies
without running the release.

```ts
const executeCommand: (command: string | string[], options: ExecuteCommandBaseOptions) => Effect<ExecResult, never, ChildProcessSpawner>
```

## ExecuteCommandBaseOptions

How {@link executeCommand} runs one command.

```ts
interface ExecuteCommandBaseOptions {
  /** Variables set over the process's own environment for this command. */
  readonly env?: Record<string, string>;
  /** Milliseconds; undefined or `<= 0` sets no deadline. */
  readonly timeout?: number;
  /**
   * Working directory for the command, and the `PROJECT_DIR` the child sees.
   *
   * Required — not optional — so every caller names the root it holds (a run's
   * session roots, a tool call's `roots.workspace`, the host's roots at
   * command entry) instead of the command reaching for an ambient one.
   * `undefined` is the honest answer only where the caller itself
   * has no folder, and it fails the run the same way the ambient miss did.
   * A command that belongs to no project runs through
   * {@link executeOutsideProject} instead.
   */
  readonly cwd: string | undefined;
  /**
   * Called with each decoded chunk of either stream as it arrives. A caller
   * that streams the output keeps what it needs itself: the result's
   * `stdout` and `stderr` then retain nothing, and the output ceiling stops
   * nothing.
   */
  readonly onOutput?: (stream: 'stdout' | 'stderr', chunk: string) => void;
  /** Skip wrapper logging (pre-platform CLI callers whose sink is the console). */
  readonly quiet?: boolean;
  /**
   * Terminate the whole process tree on interruption or timeout instead of only the
   * tracked process. Array form only: the shell form already signals its whole
   * group. Opt in for tools that hand the work to a delegate (ImageMagick and
   * GraphicsMagick rasterize PDF pages through Ghostscript) so the delegate is
   * signalled as part of the same teardown: a new process group on POSIX; on
   * Windows the spawner's `taskkill /T` already reaches the tree.
   */
  readonly killProcessTree?: boolean;
}
```

## executeOutsideProject

{@link executeCommand} for a command that belongs to no project: a version
or lookup probe, or a tool given only absolute paths. It runs in the
system's temporary directory, never the process's own working directory
(`/` for an app started from the Dock) or a project's, and its child sees
no `PROJECT_DIR` or `PROJECT_NAME`.

```ts
const executeOutsideProject: (command: string | string[], options: Omit<ExecuteCommandBaseOptions, "cwd">) => Effect<ExecResult, never, ChildProcessSpawner>
```

## existsAtAbsolute

An existence probe that asserts an absolute path and then asks `node:fs`.
A relative one is refused with a thrown `Path must be absolute`: some of
the roots searched come straight from the environment, so a probe that
quietly answered "absent" would drop those directories from PATH with
nothing to show for it.

```ts
function existsAtAbsolute(target: string): boolean
```

## expandHome

`input` with a leading `~` read as `home`, as a shell reads it: `~` alone
or followed by a separator (`/` everywhere, a backslash on Windows too);
any other spelling (`~vendor`) unchanged. `undefined` only when `input`
names the home directory and none resolves.

```ts
function expandHome(
  input: string,
  home: string | undefined,
): string | undefined
```

## FileSecrets

A host's handle on the credential directory. `onChanged` is told "re-read
this key" after every write of this handle: the process's store announces
it (`credentialChanged`, `Secrets.announcing`), as
{@link FileSecrets.watch} does every other process's.

```ts
class FileSecrets implements PlatformSecrets
```

## GlobalDatabase

The process's one handle on the global storage root, held for the process
runtime's life: every application record of that root (settings, the
update check, input history, remembered projects) goes through
it, so its `data_version` poll is forked once and no single-row read opens
a connection. Current values and input history only: no event rows.

```ts
class GlobalDatabase extends Context.Service<
  GlobalDatabase,
  {
    /** The bounded CLI input rows, oldest first, and a new last one. */
    readonly inputHistory: {
      readonly read: Effect.Effect<
        readonly InputHistoryRecord[],
        DatabaseReadFailed
      >;
      readonly append: (
        record: InputHistoryRecord,
      ) => Effect.Effect<void, DatabaseWriteFailed>;
    };
    /** The root's current values: application state, not history. */
    readonly values: CurrentValues;
  }
>()('@texra-ai/worldline/session/GlobalDatabase')
```

## homeDirectory

The user's home directory, or `undefined` where none resolves
({@link readHomeDirectory}). Every file the caller would read under the
home directory is then skipped, so the failure is logged at warn rather
than read as "no such file".

```ts
const homeDirectory: Effect.Effect<string | undefined>
```

## HomeDirectoryUnresolved

The operating system named no home directory for this user.

```ts
class HomeDirectoryUnresolved extends Schema.TaggedError<HomeDirectoryUnresolved>()(
  'HomeDirectoryUnresolved',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
)
```

## inheritedEnv

The environment a child process the harness spawns starts from: this
process's with its project's `.env` variables over it (`environment`), on
the PATH extended with the app's command directories (`withCommandDirs`,
so a GUI-launched host's child finds what its probes found), minus every
provider API-key variable the harness reads as its own credential
({@link API_KEY_ENV_NAMES}) and the requested approval policy
({@link approvalPolicyEnv}). What a child prints lands in tool results and
the transcript, so the key is never there to print. `keep` names the one
provider whose key a child agent CLI authenticates with itself. Windows
matches variable names case-insensitively, as its environment does.

```ts
const inheritedEnv: (keep?: "anthropic" | "dashscope" | "deepseek" | "glm" | "google" | "kimiCode" | "meta" | "minimax" | "moonshot" | "openai" | "xai" | undefined) => Effect<Record<string, string>, never, never>
```

## INPUT_HISTORY_LIMIT

The most input-history records the global store keeps: an append past
it removes the oldest.

```ts
const INPUT_HISTORY_LIMIT: 1000
```

## IS_WINDOWS

Whether the current platform is Windows (cached at module load).

```ts
const IS_WINDOWS: boolean
```

## isGitRepository

Whether `cwd` is inside a git work tree. A bare repository and the inside
of `.git` are not: nothing there can be checked out or written to.
`undefined` means "no folder", which is not a repository.

```ts
function isGitRepository(
  cwd: string | undefined,
): Effect.Effect<boolean, never, ChildProcessSpawner>
```

## isPathWithin

True if `target` is `base` itself or a descendant of it.
Computed via path.relative — works for both absolute and relative inputs
as long as both are resolved the same way by the caller.

```ts
function isPathWithin(base: string, target: string): boolean
```

## isSamePath

True if `a` and `b` name the same path under this platform's path rules:
both resolved, and compared without case on Windows (`path.relative`
folds case there).

```ts
function isSamePath(a: string, b: string): boolean
```

## isStrictlyWithin

True if `target` is a strict descendant of `base` (excludes `target === base`).

```ts
function isStrictlyWithin(base: string, target: string): boolean
```

## JsonConfigProvider

Store-backed {@link ConfigProvider}. Keys are relative to the catalog's
namespace and stored flat under it (`<namespace>.<key>`). Workspace values
shadow global values on read and `update()` routes writes by {@link ConfigTarget}. The project file answers
only where {@link projectValueIgnored} lets it; past it, `local` shadows
`global` for `local` rows, and `global` alone answers for the others.

```ts
class JsonConfigProvider implements ConfigProvider
```

## JsonConfigProviderOptions

The three files a {@link JsonConfigProvider} reads and writes, and the
catalog their keys resolve against.

```ts
interface JsonConfigProviderOptions {
  workspace: ConfigStore;
  global: ConfigStore;
  /** This user's private store for the workspace; see {@link ConfigTarget}. */
  local: ConfigStore;
  /** The rows the stores' keys resolve against (`ConfigProvider.catalog`). */
  catalog: SettingsCatalog;
}
```

## JsonStore

File-backed key-value store, persisted as a flat JSON object.

Shared building block for non-VS-Code platform implementations (Electron,
CLI). Writes go through `write-file-atomic`, which stages to a sibling temp
path, `fsync`s, then renames — so a crash mid-flush leaves the previous file
intact rather than corrupting the snapshot.

Each `set()` flushes as a read-modify-write against the file rather than a
dump of this instance's in-memory snapshot: the flush re-reads the file and
applies only that one mutation, so an instance held open across an awaited
operation (e.g. a network fetch) can't clobber keys a concurrent writer —
another process, or another instance on the same file — persisted in the
meantime. Flushes of a file are serialized through its write lane
(`withFileWriteLane`), which this process's writers of it share; across processes
the atomic rename is the only guarantee, so two hosts flushing the same file
in the same instant can still lose one of the two mutations. Reads (`get`,
`snapshot`, `keys`) follow the file: each compares its inode, mtime and
size with the version the view was read from (about a microsecond) and
re-reads it when they differ, so another process's or another instance's
write is served; a `set` still queued behind another one has changed
nothing yet. A changed file that cannot be read keeps the last view and
is logged once per version of the file.

`set` is the store's own write and is an `Effect`, requirement-free: it
provides the Node filesystem services its flush reads and writes through, so
a port that composes it (the config store) needs no filesystem in its own
type. Application state is owned by SQLite and secrets by `FileSecrets`;
this store serves deliberate configuration files.

```ts
class JsonStore
```

## listedEntryGone

Whether the stat of an entry a walk just listed failed because the path no
longer names something a stat can follow: it vanished in between
({@link meansAbsent}), or any `BadResource` (a link that now loops, say).
A walk drops such an entry; any other stat failure is real.

```ts
const listedEntryGone: (error: PlatformError) => boolean
```

## localBranchExists

Whether the local branch `branch` exists.

```ts
function localBranchExists(
  cwd: string,
  branch: string,
): Effect.Effect<boolean, never, ChildProcessSpawner>
```

## LogEntry

One diagnostic record, shaped by Effect's own structured formatter rather
than by a type of ours: `Logger.formatStructured` already carries level,
fiber, timestamp, message, cause, annotations, and spans. Its `level` is
typed `string`; here it is the call's severity, upper-cased, as the
formatter writes it, so a sink's switch over it is exhaustive.

```ts
type LogEntry = Omit<
  ReturnType<typeof Logger.formatStructured.log>,
  'level'
> & { readonly level: Uppercase<LogLevel.Severity> };
```

## LogSink

Where a host's log entries go (`setLogSink`): one entry at a time, and
an optional release when another sink replaces it.

```ts
interface LogSink {
  write(entry: LogEntry): void;
  dispose?(): void;
}
```

## machineGit

Run one `git` command that may change something (a clone, a fetch, a
checkout) under the machine git environment, with `env` added over it and
`input` on stdin. It reads both streams to the exit and fails only when
the process could not run or its output could not be read; a non-zero
exit is the caller's to word.

```ts
const machineGit: (args: readonly string[], options?: undefined | { readonly cwd?: string | undefined; readonly env?: Readonly<Record<string, string>> | undefined; readonly input?: string | undefined; }) => Effect<{ code: ExitCode; stderr: string; stdout: string; }, PlatformError, ChildProcessSpawner>
```

## meansAbsent

Whether a failure means nothing is at the path: it is not there
(`ENOENT`), or a parent component is a file rather than a directory
(`ENOTDIR`), the two cases Node's own `statSync(path, { throwIfNoEntry:
false })` reads as no entry. It answers for the standard library's
`PlatformError`, which reports `ENOTDIR` as `BadResource`, and for a bare
Node error. Every other failure (`EACCES`, `ELOOP`, `EISDIR`, ...) is not
absence and propagates from a caller that recovers only this.

```ts
const meansAbsent: (error: unknown) => boolean
```

## nodeFileServices

Node's file services: `FileSystem` (with the one-call native `realPath`
and uninterruptible writes) and `Path`. The process platform, the JSON and credential stores and the
hosts' own reads all provide this one layer.

```ts
const nodeFileServices: Layer.Layer<FileSystem.FileSystem | Path.Path>
```

## nodePlatform

Construct the Node services required by the agent package: the process
platform plus the workspace roots of `workspaceDir`.

Configuration and state are process-local, while run artifacts use the
ordinary Node storage layout.

```ts
function nodePlatform(options: NodePlatformOptions): AgentPlatform
```

## NodePlatformOptions

Filesystem locations used by the default Node platform.

```ts
interface NodePlatformOptions {
  readonly workspaceDir?: string;
  /**
   * The directory this platform stores run history, checkpoints and its
   * global state under, and reads the user's own files from: its
   * `mcp.json`, the `AGENTS.md` every workspace's runs follow beside the
   * workspace's own, and, given skill sources, the skills under its
   * `skills/`. Required: the
   * package never falls back to a per-user default directory.
   */
  readonly storageDir: string;
  /** The catalog the platform's config resolves against (`settingsCatalog`);
   *  absent, the harness's rows alone, under the `harness` namespace. */
  readonly settings?: SettingsCatalog;
}
```

## nodePlatformServices

Node's filesystem, path and child-process services, the spawner
supervised so a child that outlives its teardown budget is killed and
reported.

```ts
const nodePlatformServices: Layer.Layer<
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner
>
```

## NodeWorkspaceRootsInit

What a Node host names to open one workspace folder's roots.

```ts
interface NodeWorkspaceRootsInit {
  /** The canonical workspace root (`canonicalizeWorkspaceRoot`), decided by
   *  the host where it reads it; undefined when no folder is open. */
  readonly workspaceRoot: string | undefined;
  /** The storage root this process opened (`WorkspaceRoots.storageRoot`). */
  readonly storageRoot: string;
  /** The workspace, local and global config stores to build the file-backed
   *  provider from, or the provider a host already built from them (the
   *  CLI's, opened by its startup read). */
  readonly config: JsonConfigProviderOptions | ConfigProvider;
  /** The project's state store when another process holds it (a background
   *  service the host is a client of); absent, the project's own store opens
   *  in the caller's scope. */
  readonly workspaceState?: StateStore;
}
```

## openNodeWorkspaceRoots

Open the `WorkspaceRoots` for one workspace folder: its pinned storage
path under the storage root, the file-backed config provider, the
project's state store (held for the caller's scope, opened by the
process's `StateStores`), the repository's settings and the process's
application state (`AppState`). Every host (and the desktop, once per
open project) opens its roots here.

```ts
const openNodeWorkspaceRoots: (
  init: NodeWorkspaceRootsInit,
) => Effect.Effect<
  WorkspaceRoots,
  DatabaseOpenFailed,
  Scope.Scope | StateStores | AppState
>
```

## originDefaultBranch

The default branch `origin/HEAD` points at (`main` for `origin/main`), or
null when the clone has no such ref.

```ts
function originDefaultBranch(
  cwd: string,
): Effect.Effect<string | null, never, ChildProcessSpawner>
```

## originUrl

The URL of the `origin` remote, or null when there is none.

```ts
function originUrl(
  cwd: string,
): Effect.Effect<string | null, never, ChildProcessSpawner>
```

## pathExists

`FileSystem.exists` with a path whose parent is not a directory (`ENOTDIR`)
counted as absent alongside `ENOENT`; the standard library reports that
case as `BadResource`. {@link meansAbsent} names ENOTDIR specifically, so
an operational failure (`ELOOP`, `EACCES`) still propagates instead of
reading as "absent".

This probe follows links, so a dangling symlink reads as absent (ENOENT)
while a circular one raises ELOOP and propagates, unlike the lstat-backed
{@link entryExists}. A
caller asking whether a dependency, figure, bibliography or input *file* is
unusable wants the follow; a caller asking whether the path names an entry
wants `entryExists`.

The caller passes the filesystem it probes with, so a rooted view answers
for the paths inside its root and the process filesystem answers for the
rest.

```ts
const pathExists: (fs: FileSystem, target: string) => Effect<boolean, PlatformError, never>
```

## probeVersion

Run the version command `command` outside any project, quietly and for at
most five seconds: whether it answered (it exited 0, or printed a version,
since some tools exit non-zero for their version command), and how it
ended. The one reading of "this tool is installed" a probe makes.

```ts
const probeVersion: (command: readonly string[]) => Effect<{ readonly answered: boolean; readonly result: ExecResult; }, never, ChildProcessSpawner>
```

## processRunning

Whether a process with the id `pid` is running on this machine.

```ts
function processRunning(pid: number): boolean
```

## projectValueIgnored

Whether a project file's `value` for a key of catalog row `row` is ignored:
the one scope rule every read and the open-time warning share. A row the
catalog leaves at the workspace scope reads its project value; a `global` or
`local` row (the approval settings) does not, so a cloned repository cannot
set it, except that a `projectMayOptOut` row (telemetry) still takes
anything but `true`.

```ts
function projectValueIgnored(
  row: SettingRow | undefined,
  value: unknown,
): boolean
```

## readDirectoryTypedTolerant

`readDirectoryTyped` for listings that must survive one bad entry: an entry
whose type cannot be read is dropped with a warning naming it and the
reason, instead of failing the whole directory.

The listing comes from `readdir(..., { withFileTypes: true })`, so each
entry brings its own type and needs no second syscall. That is also what
keeps a directory that is readable but not searchable (`r--` on Unix)
listed: a probe would fail `EACCES` on every entry, and the tree would
render empty though its names are readable. Only an entry whose
dirent type the platform left `Unknown` is probed, and only that probe's
failure costs a row. The strict form stays with the containment and
deletion walkers, where a refused answer is the safe one.

```ts
const readDirectoryTypedTolerant: (target: string) => Effect<(readonly [string, Type])[], PlatformError, FileSystem | Path>
```

## readEditorText

The file's bytes decoded as UTF-8, as an editor holds them
({@link EditorText}). `FileSystem.readFileString` is not this: it decodes
through a `TextDecoder`, which drops a leading UTF-8 BOM, and the editor
then writes its buffer back without it.

The caller passes the filesystem it reads from, so a rooted view answers for
the paths inside its root and the process filesystem answers for the rest.

```ts
const readEditorText: (fs: FileSystem, target: string) => Effect<EditorText, PlatformError, never>
```

## readHomeDirectory

The user's home directory, read now, or why none resolves.
`os.homedir()` throws a SystemError (UV_ENOENT) where it cannot be
determined (a uid with no passwd entry and no `HOME`: containers, CI, some
remote setups), and can return an empty string. The one read of it: a
synchronous caller (a redaction, a display) reads this, an Effect caller
{@link homeDirectory}.

```ts
function readHomeDirectory(): Result.Result<
  string,
  HomeDirectoryUnresolved
>
```

## readNormalizedFile

The text of {@link readEditorText}, for a reader that writes nothing back.

```ts
const readNormalizedFile: (fs: FileSystem, target: string) => Effect<string, PlatformError, never>
```

## relativeToRoot

The path of `filePath` relative to `root`, following symlinks on either
side, or `undefined` when it resolves outside `root`. The caller decides
what an outside path becomes.

```ts
function relativeToRoot(
  root: string,
  filePath: string,
): string | undefined
```

## removeBestEffort

Remove each of `paths` from `fs`, eight at a time, as a best-effort sweep:
a path already gone counts as removed (`force`), and a failure is logged
at warn without stopping the rest. Answers the paths it removed, so a
caller can name the ones it did not. `what` names a path in the log
(`backup file`, `build directory`); `recursive` removes a directory with
its contents. The caller sets the log channel.

```ts
const removeBestEffort: (fs: FileSystem, paths: readonly string[], what: string, options?: undefined | { readonly recursive?: boolean | undefined; }) => Effect<string[], never, never>
```

## repositoryRoot

The top-level directory of the work tree holding `cwd`, or null.

```ts
function repositoryRoot(
  cwd: string,
): Effect.Effect<string | null, never, ChildProcessSpawner>
```

## resolveGlobalStoragePath

The process-wide storage directory under a storage root.

```ts
function resolveGlobalStoragePath(storageRoot: string): string
```

## resolveWorkspaceStoragePath

One workspace's storage directory under a storage root, keyed by the
workspace's identity (`no-workspace` for none).

```ts
function resolveWorkspaceStoragePath(
  storageRoot: string,
  workspaceRoot: string | undefined,
): string
```

## runsInWsl

Whether this process runs inside Windows Subsystem for Linux (WSL), where
a tool installed on the Windows side is not on this side's PATH. `is-wsl`
computes the answer once, at import.

```ts
function runsInWsl(): boolean
```

## secretsDirectory

The credential directory under a storage root.

```ts
function secretsDirectory(storageRoot: string): string
```

## setLogSink

Install the host sink, disposing whatever it replaces. Entries are redacted
unless the host identifies a local operator terminal as trusted. Passing
`null` restores the console fallback.

```ts
function setLogSink(
  next: LogSink | null,
  options: { readonly trusted?: boolean } = {},
): void
```

## statIfPresent

What `target` resolves to, links followed, or `undefined` when nothing is
there ({@link meansAbsent}). A dangling link resolves to nothing; every
other failure propagates, as in {@link entryTypeIn}.

```ts
const statIfPresent: (fs: FileSystem, target: string) => Effect<Info | undefined, PlatformError, never>
```

## userShell

The path of the person's shell, for a terminal they type in and a report
of their setup. On Windows it is `ComSpec`, the shell Windows starts (a
`SHELL` there names a Git Bash or MSYS session, not the machine's). On
POSIX it is `SHELL`, else the account's passwd entry (a GUI app launchd
starts inherits no `SHELL`). `undefined` when none names one. A command
the harness runs uses `commandShell` instead.

```ts
const userShell: Effect.Effect<string | undefined>
```

## whichOnExtendedPath

Resolve `name` the way a shell would, or null on a miss: on
{@link commandPath}, or on `options.path` extended the same way. In-process (npm `which`), and PATHEXT-aware on Windows, so a bare
`npm` resolves to its `npm.cmd` shim without spawning `where`/`which`.

```ts
function whichOnExtendedPath(
  name: string,
  appDirs: readonly string[],
  options: {
    /** The extensions a Windows lookup accepts; `PATHEXT` when absent. */
    readonly pathExt?: string;
    /** The PATH the command's own environment names, searched in place of
     *  the process's: the child runs on it, so the lookup reads it too. */
    readonly path?: string;
  } = {},
): string | null
```

## withCommandDirs

`env` on the PATH extended with the app's {@link CommandDirs}.

```ts
const withCommandDirs: <T extends NodeJS.ProcessEnv>(env: T) => Effect<T, never, never>
```

## withExtendedPath

Return a copy of `env` whose PATH is {@link extendEnvPath}'s, written under
the key the environment already uses. Windows spells it `Path`, and a
plain object copied out of `process.env` is case-sensitive, so writing
`PATH` beside it would hand a child two spellings of one variable.

```ts
function withExtendedPath<T extends NodeJS.ProcessEnv>(
  env: T,
  appDirs: readonly string[],
): T
```

## workspaceRelativePath

The workspace-relative form of `filePath`, symlink-aware. A path outside
the workspace (or with no workspace open) comes back as the caller's own
path, normalized.

```ts
function workspaceRelativePath(
  root: string | undefined,
  filePath: string,
): string
```

## writeEditorText

Make the file at `target` hold `text`, an editor's LF text: written with
CRLF line endings when the file it replaces had them (`existing`, as
{@link readEditorText} read it; `null` for a new file, whose directory
exists). The text is staged beside the file and renamed over it through
`fs`, so a write that fails partway leaves the file as it was, a rooted
view confines the file's real path as well as the one named, and an
existing file is replaced where a symlink points, with the mode it had.

Every write of a workspace file on someone's word goes through this: an
approved edit of a run and a person's save. The caller holds the file's
write lane around its read and this write.

```ts
const writeEditorText: (fs: FileSystem, target: string, text: string, existing: EditorText | null) => Effect<void, PlatformError, never>
```

## writeFileAtomic

Crash-safe replace, delegated to `write-file-atomic` rather than
re-derived: it stages under a name
unique across processes and threads, fsyncs, preserves an existing
target's mode and ownership, and resolves the target's real path so a
symlinked target is replaced where it points. For durable state a torn
file would make unreadable on resume. A workspace file is replaced through
its own view instead ({@link writeEditorText}), which keeps it confined.

```ts
const writeFileAtomic: (target: string, data: Uint8Array<ArrayBufferLike>) => Effect<void, PlatformError, never>
```

## writeLogLine

One `WARN` channel line, for the few synchronous publication points with no
fiber to run `Effect.log*` on (the trace emitter, pre-runtime and shutdown
paths). The entry has the shape the logger layer writes.

```ts
function writeLogLine(channel: string, message: string): void
```
