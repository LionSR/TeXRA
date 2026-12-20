# `@texra-ai/worldline`

<!-- Generated from `packages/harness/src/index.ts` by `npm run docgen`; do not edit. -->

`@texra-ai/worldline`: run an agent from a Node program, stated in Effect.

> **Guide:** Read [Philosophy & Architecture](/api/) and
> [Durable Protocol & Recovery](/api/durable-protocol) for how the runtime
> works and how to embed it.

What an embedder needs to know, in order:

1. `Sessions.layer({ platform, plugins, client })` builds the process.
   `platform` comes from `nodePlatform()` in `./node`; `plugins` is
   `harnessBuiltins` from `./builtins`, plus any plugin of your own;
   `client` names your app to the model providers (`{ name, id }`).
2. `sessions.open(roots)` gives the {@link Session} of one workspace.
3. `session.start({ system, tools, instruction, model })` gives a
   {@link Run}: read
   `run.events` for its progress (`run.events.pipe(responseText)` for
   just the answer's text) and `run.result` for how it ended.
4. `session.resume(runId)` continues a run a persistent session stored.
5. `session.attach({ approve })` answers the approvals a run asks for.

Model requests go through the harness's own HTTP transport. To answer them
yourself (a scripted model in a test), merge {@link ModelFetch} beneath
`Sessions.layer` with `Layer.provideMerge`.

The surface is Effect: nothing here calls `Effect.runPromise`; your
program runs it at its own entry point. A start, a resume and an open
fail with the tagged errors listed below; a `session.request` is refused
with the ones on `./schemas` (`RequestError`).

### Companion subpaths

- [`@texra-ai/worldline/schemas`](./schemas): browser-safe Effect Schemas, view
  types (`SessionView`, `RunView`, `TranscriptView`), and pure view queries.
- [`@texra-ai/worldline/transcript`](./transcript): browser-safe transcript row
  projections and `openSessionView` for UI renderers.
- [`@texra-ai/worldline/builtins`](./builtins): the built-in plugins
  (`harnessBuiltins`, or one by one).
- [`@texra-ai/worldline/plugins`](./plugins): what a tool or plugin is
  written with (`defineTool`, `definePlugin`, `ToolContext`, `Settings`,
  `WorkspaceFs`).
- [`@texra-ai/worldline/node`](./node): `nodePlatform(options)` and Node.js
  filesystem, SQLite, and process building blocks.
- [`@texra-ai/worldline/host`](./host): what a full application host (TeXRA's
  editor, desktop and terminal apps) composes beyond this entry:
  `processLayer`, the installed plugins, and the config and state stores.

## AgentEvent

Discriminated union of every event the SDK surface emits.

```ts
type AgentEvent =
  | TraceRow<(typeof TRACE_ROW_TYPES)[number]>
  | StreamStartEvent
  | StreamChunkEvent
  | StreamEndEvent;
```

## AgentPlatform

The process services the package composes, together with the workspace
roots the package's runs work in. `nodePlatform()` builds all of them; an
embedder supplying its own names its workspace roots beside them.

```ts
interface AgentPlatform {
  readonly roots: WorkspaceRoots;
  /** The secret store this process's `Secrets` service reads from. */
  readonly secrets: CredentialStore;
}
```

## AgentRunQuery

Match the same literal id prefix as {@link ProjectRunQuery}. A numeric
limit counts every match. With `{ continues, blocked }`, omit finished
programs, keep at most `blocked` explanations and stop once `continues`
resumable runs have been found.

```ts
type AgentRunQuery = typeof AgentRunQuerySchema.Type;
```

## AgentRuntimeEmitOptions

How a notice is shown beyond its payload (`Notices.emit`).

```ts
interface AgentRuntimeEmitOptions {
  /**
   * Shown through `requestShowError` on the same host when presenting this
   * event throws, live or on replay: for a notice that is a failure's only
   * surface.
   */
  readonly fallbackMessage?: string;
}
```

## ApprovalHandler

A host's answer to each request a run of the session waits on: an
approval, or a denial with its reason. The session gives it to the
waiting call through the same `request.decide` a {@link Session.request}
sends. A handler that
fails, throws, or answers with a decision the request's kind does not
take is a denial, with the cause logged; it may take as long as it needs.

```ts
type ApprovalHandler = (
  request: PendingRequest,
) => Effect.Effect<RequestDecision, Error>;
```

## Composition

What an embedder composes the process from: its platform, its plugins
(the harness's built-ins among them), the app it is, and its skill
sources, without which it discovers no skills. The setting rows its
plugins read travel with the platform's config (`ConfigProvider.catalog`).

```ts
interface Composition {
  readonly platform: AgentPlatform;
  readonly plugins: readonly Plugin[];
  /** The app the process signs in and sends model requests as: OpenAI shows
   *  its `name` for a ChatGPT sign-in, and its `id` attributes a Grok
   *  sign-in, namespaces a ChatGPT plan's tools and is the client name an
   *  MCP server is told. */
  readonly client: ClientIdentity;
  readonly skills?: HostSkillOptions;
}
```

## ConversationExcerpt

Numbered messages and the size of the conversation they came from.

```ts
type ConversationExcerpt = typeof ConversationExcerptSchema.Type;
```

## DatabaseOpenFailed

The database could not be opened, or its schema could not be applied.

```ts
class DatabaseOpenFailed extends Schema.TaggedError<DatabaseOpenFailed>()(
  'DatabaseOpenFailed',
  storeFailure,
)
```

## DatabaseReadFailed

A query failed or encountered an invalid persisted row.

```ts
class DatabaseReadFailed extends Schema.TaggedError<DatabaseReadFailed>()(
  'DatabaseReadFailed',
  storeFailure,
)
```

## DatabaseWriteFailed

A batch was rejected whole: no member or sequence moved.

```ts
class DatabaseWriteFailed extends Schema.TaggedError<DatabaseWriteFailed>()(
  'DatabaseWriteFailed',
  storeFailure,
)
```

## HeldRun

What this process holds of one run ({@link LocalSession.held}): a launch
of it in flight here; a run with none has no record.

```ts
interface HeldRun {
  readonly runId: RunId;
  /** Resolves once every owner of it here has left. */
  readonly drained: Effect.Effect<void>;
  /** Why its running loop would refuse to switch to `model`; undefined
   *  when it would not, or when no loop of it runs here. */
  readonly modelSwitchDisabledReason: (
    model: string,
  ) => Effect.Effect<string | undefined, RouteUnavailable>;
}
```

## HISTORY_TABLES

The tables a history query reads and their columns, in order: the public
contract of `executions` `query`. A column changes meaning only with a
new name. `position` is load order, not the database's commit ordinal: a
rebuilt store renumbers it.

```ts
const HISTORY_TABLES: Readonly<{ model_calls: readonly ["position", "run_id", "invocation_id", "attempt", "model", "status", "output", "input_tokens", "output_tokens", "cost", "started_at", "ended_at"]; run_tree: readonly ["ancestor_id", "id", "depth"]; runs: readonly ["id", "parent_id", "parent_call_position", "kind", "name", "model", "description", "started_at", "status", "outcome", "cost", "input_tokens", "output_tokens"]; tool_calls: readonly ["position", "run_id", "call_id", "script_call_id", "tool", "input", "status", "output", "value", "error", "issued_at", "started_at", "ended_at"]; }>
```

## HostInteractions

The host's presentation surface for a session: what a host
can show or do on the runtime's behalf. It answers nothing. Every request a
run makes of a person is one the session view lists and a `request.decide`
command a surface sends, so there is no queue behind this port and no
method returns a decision.

```ts
interface HostInteractions {
  /**
   * Present a runtime event through the active host attachment. Presentation
   * is fire-and-forget: a host that cannot render an event logs the cause. A
   * host may answer with the program that puts the event on screen; nothing
   * waits on it, and its failure is reported rather than dropped (see
   * `presentOn`).
   */
  emit?<K extends RuntimePresentationEvent>(
    event: K,
    payload: RuntimePresentationEventPayloads[K],
  ): HostPresentation;
  /**
   * This host has no channel that can answer an approval prompt (a headless
   * run, an embedder with no surface): a fact about the host alone. The
   * session applies its approval policy to it, both when it decides a request
   * and when it withholds approval-gated tools from a run.
   */
  readonly approvalPromptsUnavailable?: boolean;
}
```

## HostPresentation

What a host answers an `emit` with: the program that presents the notice,
or nothing when the host already presented it. Presentation is
fire-and-forget, so the runtime forks that program and reports its
failure — which is why a host hands it over rather than running a fiber
of its own.

```ts
type HostPresentation = Effect.Effect<void, Error> | void;
```

## HostSkillOptions

A process's skill sources (`ProcessLayerOptions.skills`,
`Composition.skills`): its bundled resources tree, under which each of its
tool plugins ships its bundled skills (`plugins/<id>/skills`), the folder
it keeps in each project, and its extra skill roots (the CLI's flags). Discovery reads custom roots, project skills, user skills (the
storage root's `skills/`) and the bundled ones in that precedence. A
process given none discovers no skills at all.

```ts
interface HostSkillOptions {
  readonly resourcesPath: string;
  /**
   * The folder the host keeps in each project, relative to a session's
   * workspace (TeXRA's `.texra`): its `skills/` holds the project's own
   * skills. Absent, a project has no skills but those a custom root or the
   * other agent tools' folders hold.
   */
  readonly projectDataDirName?: string;
  /** Custom skill roots, which take precedence over project, user and
   *  bundled skills; a relative path resolves from the workspace, else the
   *  home directory. None when absent. */
  readonly additionalPaths?: readonly string[];
}
```

## isOutcomeOf

Whether `outcome` answers a request of `kind`: how a client reads an
answer that crossed a process boundary.

```ts
const isOutcomeOf: <K extends RuntimeCommand["kind"]>(kind: K, outcome: Outcome) => outcome is OutcomeOf<K>
```

## LaunchError

What a launch refuses before any model work: the two an embedder
branches on. A run that fails after acceptance fails with
{@link RunFailure} instead.

```ts
type LaunchError = LaunchRefused | ToolsRefused;
```

## LaunchRefused

A launch or resume refused before its run opens, for what its caller
asked: an unknown model (with the `notice` a host shows in place of the
message), a tool this build does not have, a configuration its schema
rejects, a conversation with no task, a run id already in use, a parent
that is gone or was stopped, or a resume with nothing to continue from.
Every host presents it as the caller's error, never as a crash.

```ts
class LaunchRefused extends Schema.TaggedError<LaunchRefused>()(
  'LaunchRefused',
  {
    message: Schema.String,
    notice: Schema.optional(LaunchNoticeSchema),
  },
)
```

## LocalSession

A session this process holds, as `Sessions.open` returns it: everything
a {@link Session} has, plus the runs this process is running, its store's
positions and its notices.

```ts
interface LocalSession extends Session<Run> {
  /** Set when opening found a damaged store and moved it aside to start
   *  fresh; tell the person once. */
  readonly storeMovedAside: SessionStoreMovedAside | null;
  readonly view: Session['view'] & {
    /** Identifies this store across reopens and repairs. */
    readonly historyId: string;
    /** One snapshot from the store with every run's summary and the
     * transcripts of just the runs named. */
    readonly read: (
      runIds: readonly RunId[],
    ) => Effect.Effect<SessionView, Error>;
    /** The position of the store's latest write. Pass it to
     *  {@link eventBatches} to see only what is written from now on. */
    readonly head: () => CommitOrdinal;
    /** Wait until the local view has applied a commit, including a write
     *  that changed no visible data. */
    readonly applied: (commit: CommitOrdinal) => Effect.Effect<SessionView>;
    /**
     * Available display rows after `from` in commit order, followed by
     * new writes. Each batch reports the last commit read in `through`.
     * Deletion can leave an empty interval. Active readers still receive
     * the deletion itself, even when cleanup finishes before they read.
     *
     * The view applies writes on a separate fiber. Use `applied(through)`
     * when the next operation needs a snapshot that includes these writes.
     */
    readonly eventBatches: (
      from: CommitOrdinal,
    ) => Stream.Stream<SessionBatch<DisplayRow>, DatabaseReadFailed>;
  };
  /** The result of an activation identified across a process boundary.
   *  A remote view has seen this end once its cursor reaches `at`.
   *  A later activation has its own end. */
  readonly runResult: (
    runId: RunId,
    activation: CommitOrdinal,
  ) => Effect.Effect<
    {
      readonly at: CommitOrdinal;
      readonly end: RunEnd;
    },
    RunFailure
  >;
  /** The run `runId` if this process is running it. */
  readonly held: (runId: RunId) => HeldRun | undefined;
  /** The ids of all runs opening or running in this process, in registration
   *  order. The snapshot changes only on a launch or exit. */
  readonly heldIds: () => readonly RunId[];
  /** Show a notice through the attached host; a notice raised while no
   *  host is attached waits for the next one. */
  readonly emit: Notices['emit'];
  /** Wait until everything already sent to the session is written, shown
   *  in the view, and handled: for example, a failed run's end has been
   *  shown to the attached host (or queued for the next one). */
  readonly drained: Effect.Effect<void>;
}
```

## ModelFetch

The fetch every model request of the process's runs goes through, when the
embedder supplies one: a fake model for a test or an example, a recording
or instrumented transport. Merge it beneath `Sessions.layer` (or
`processLayer`) with `Layer.provideMerge`, so it stays in the context the
runs read; the supplied fetch then owns the proxy policy and the timeouts
too. Absent, the harness's own transport carries model traffic:
the environment's proxy policy, a project's `.env` proxy over it, and the
long-stream timeouts a streamed reasoning turn needs. A service read as an
option, not a `Context.Reference`, because that default depends on the
run's project.

```ts
class ModelFetch extends Context.Service<ModelFetch, typeof fetch>()(
  '@texra-ai/worldline/ModelFetch',
)
```

## Notices

What shows a notice: a session's {@link Interactions}, or a window's own
host ({@link presenterOn}).

```ts
interface Notices {
  emit<K extends RuntimePresentationEvent>(
    event: K,
    payload: RuntimePresentationEventPayloads[K],
    options?: AgentRuntimeEmitOptions,
  ): Effect.Effect<void>;
}
```

## OpenOptions

How a root's session is opened. A later open of the same root gets the
session already there, and must ask for the same store: one that
differs fails with `SessionOptionsConflict`. What `answeredFromView`
says is read only by the open that builds the session.

```ts
interface OpenOptions {
  /** Keep the session's history in the root's SQLite store (under
   *  `roots.storage`, the store every host keeps), so a later process
   *  reopens it and resumes its runs. Absent, the store is in memory and
   *  ends with the session. */
  readonly persistent?: boolean;
  /**
   * True when a person is present to answer the runs' requests from the
   * view (`request.decide`), as in an editor window. Absent or false,
   * nobody can answer until a host with an `approve` handler attaches
   * ({@link Session.attach}), so every request is denied. A session
   * resumes nothing at open either way: a run a closed or crashed process
   * left unfinished is listed as interrupted and continues on a resume.
   */
  readonly answeredFromView?: boolean;
}
```

## Outcome

What the runtime answers a request with.

```ts
type Outcome = typeof OutcomeSchema.Type;
```

## OutcomeOf

What a request of kind `K` is answered with: `done` unless it is one of
the kinds above.

```ts
type OutcomeOf<K extends RuntimeCommand['kind']> = Extract<
  Outcome,
  {
    kind: K extends keyof typeof OUTCOME_KIND
      ? (typeof OUTCOME_KIND)[K]
      : 'done';
  }
>;
```

## PluginsRefused

The plugin list cannot be composed, for a defect `toolTable` refuses: an
id that is not lowercase letters, digits and dashes, an id or tool name
listed twice, a switch on a plugin with no availability probe, a
`requires` naming a plugin not listed, two script modules of one name, or
a program that is not one of its plugin's script modules.

```ts
class PluginsRefused extends Schema.TaggedError<PluginsRefused>()(
  'PluginsRefused',
  {
    message: Schema.String,
  },
)
```

## ProjectRun

The project and status of one top-level run.

```ts
type ProjectRun = typeof ProjectRunSchema.Type;
```

## ProjectRunQuery

Select ids beginning with a literal, case-sensitive `prefix` and take
the newest `limit` matches. Omit either for no restriction. The task
list across projects also keeps live matches beyond the limit.

```ts
type ProjectRunQuery = typeof ProjectRunQuerySchema.Type;
```

## responseText

The model's answer text out of a run's events, chunk by chunk as it
streams: `run.events.pipe(responseText)`.

A `stream.chunk` names only its stream, and a run streams more than its
answer: the model's thinking and what a running tool prints are chunks
too. This keeps the chunks of the streams that opened as a model response
and drops the rest. A response read back after it streamed (`Run.events`
of a run that has answered) arrives as one chunk of its text. A model
call that fails and is retried has already streamed its partial answer;
the retry's answer follows it.

```ts
const responseText: <E, R>(events: Stream<AgentEvent, E, R>) => Stream<string, E, R>
```

## ResumeInput

What a resume takes besides the run's id: the same custom tools the
run was started with, whether it stays open for follow-ups, and the
provider keys of the environment it resumes from.

```ts
type ResumeInput = Pick<
  StartInput,
  'runTools' | 'interactive' | 'apiKeys'
>;
```

## ResumeRefused

A run `session.resume` will not continue, for the runtime's reason
(`ResumeRejection`).

```ts
class ResumeRefused extends Schema.TaggedError<ResumeRefused>()(
  'ResumeRefused',
  {
    runId: Schema.String,
    reason: ResumeRejectionSchema,
    message: Schema.String,
  },
)
```

## RouteUnavailable

No route can carry a model call now: its credential is missing or cannot
be read, the subscription session needs a sign-in, or the model is unknown
or unavailable. A failure of the
harness's own model access, never a vendor's (that is llm's `ModelError`).
A missing key is the one fact a host acts on (it offers the key
setting); any other failure is read as its message, which for a
subscription session is the session's own failure, recorded with its
route and remedy (`session`) on the run's `route` failure.

```ts
class RouteUnavailable extends Schema.TaggedError<RouteUnavailable>()(
  'RouteUnavailable',
  {
    ...RouteFailureFieldsSchema.fields,
    cause: Schema.optional(Schema.Defect()),
  },
)
```

## Run

An activation in the session that owns its history.

```ts
interface Run extends RunHandle {
  /**
   * This run's summary and transcript through its outcome, with the
   * complete session listing at each change. Reading selects this run.
   * For changes across runs, use `session.view.changes`. Once another activation takes this id,
   * a new reader sees no snapshots. Use `events` to replay this activation.
   */
  readonly view: Stream.Stream<SessionView>;
  /**
   * What the run does as it does it: streamed text, tool calls, stages,
   * usage. Pipe it through `responseText` for just the answer's text.
   * Ends when the run ends, and fails as {@link result} does. Read it as
   * often as you like and whenever you like: each read is this activation's
   * events read back from the session, from the activation's start, and
   * stopping early stops your reading, not the run. A stream that ended
   * before the read reached it arrives whole, as one chunk.
   */
  readonly events: Stream.Stream<AgentEvent, RunFailure>;
}
```

## RunDeletion

What `Session.deleteRuns` did (`RunDeletionSchema` in
`@texra-ai/worldline/schemas`).

```ts
type RunDeletion = typeof RunDeletionSchema.Type;
```

## RunEnd

How a run's activation ended: its outcome, its classified error, its
usage and its output ({@link RunEndSchema}).

```ts
type RunEnd = typeof RunEndSchema.Type;
```

## RunFailure

A run that failed on its own: an activation with no readable end.
`cause` is what the launch path failed with, when something did; a run
that ended without a recorded end and no failure of its own has none.

```ts
class RunFailure extends Schema.TaggedError<RunFailure>()('RunFailure', {
  cause: Schema.optional(Schema.Defect()),
  message: Schema.String,
})
```

## RunHandle

An activation and its result, whether it runs here or in the background service.

```ts
interface RunHandle {
  /** The run's id, known before its first model call. */
  readonly runId: RunId;
  /** The commit of the activation this handle is for: the one `start` or
   *  `resume` opened, or the running one a resume of a live run answers.
   *  {@link LocalSession.runResult} reads that activation across processes. */
  readonly activation: CommitOrdinal;
  /**
   * How this activation ended: the end it stored, whatever its outcome. A
   * failed run's end carries its classified `error`, a stopped one's is
   * `cancelled`. It fails with {@link RunFailure} only when the activation
   * stored no end that can be read. It arrives once the session view shows
   * that end. Readers of this handle share the same committed result.
   */
  readonly result: Effect.Effect<RunEnd, RunFailure>;
}
```

## RunRecords

One run's committed records (`Session.records`), read from the session's
store as of each call (`RUN_RECORDS` in `@texra-ai/worldline/schemas`).
A read fails with the store's
error, or, on a session another process holds, with why that process did
not answer.

```ts
type RunRecords = {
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
```

## RunReference

A current run id or the specific task selected by the reader.

```ts
type RunReference = typeof RunReferenceSchema.Type;
```

## RuntimePresentationEvent

The name of a notice the runtime asks a host to show.

```ts
type RuntimePresentationEvent = keyof RuntimePresentationEventPayloads;
```

## RuntimePresentationEventPayloads

The notices the runtime and an embedder's tools show a person through the
session's host, each named for what it says, never for a screen of one
application. They are not progress facts and are not stored. Hosts may
render them, ignore them, or route them to their own presentation channel
without changing the agent loop. Presentation is fire-and-forget: a host
that cannot render an event logs the cause itself.

```ts
interface RuntimePresentationEventPayloads {
  requestShowInstruction: RequestShowInstructionPayload;
  requestShowError: RequestShowErrorPayload;
}
```

## Session

One workspace's runs, the view of them, its store's records, and the
hosts attached to it. `Sessions.open` gives the {@link LocalSession}
this process holds; a window connected to a background process holds a
plain `Session`, whose members that process answers.

```ts
interface Session<
  Handle extends RunHandle = RunHandle,
> extends SessionHistory {
  readonly roots: WorkspaceRoots;
  /** The session's state as immutable snapshots: its runs, their status,
   *  and the requests waiting on a person. */
  readonly view: LiveSessionView & {
    /** A separate reader's inputs. Start at cursor zero for a fresh view.
     *  A reader resuming from a recent commit reuses its listing and receives
     *  the named transcripts and subsequent changes without changing this view.
     *  Writes outside the listing and selection can advance the store without
     *  sending this reader a batch. */
    readonly watch: WatchSession;
  };
  /**
   * Start a run. Succeeds once the run exists: it is in the view and its
   * events are flowing. A caller that does not get a {@link RunHandle} back has
   * none running, even if interrupted halfway. A failure before then is
   * returned to you and shown to no host: an input the launch will not run
   * is a `LaunchRefused`, which for an unknown model carries
   * the notice a host shows for it.
   */
  readonly start: (
    input: StartInput,
  ) => Effect.Effect<Handle, LaunchError | RunFailure>;
  /**
   * Continue a stored run from where its history stops, with the same kind
   * of handle {@link start} gives. Pass the custom `runTools` it was started
   * with. Tools are checked before the session opens or joins the requested
   * run. Concurrent callers receive handles for the same activation. A run
   * that cannot continue fails with {@link ResumeRefused}, whose `reason`
   * says why.
   */
  readonly resume: (
    runId: RunId,
    input?: ResumeInput,
  ) => Effect.Effect<Handle, ResumeRefused | LaunchError | RunFailure>;
  /** Everything else you ask of the session, as one typed request
   *  (`RuntimeCommand` in `./schemas`: send a follow-up, answer an
   *  approval, stop, fork or delete a run, switch its model, and so on).
   *  Answered exactly once, with the outcome its kind is answered with
   *  (`OutcomeOf`) or a {@link RequestError}. A decision a request's kind
   *  does not take is `Rejected`. */
  readonly request: <R extends RuntimeCommand>(
    request: R,
  ) => Effect.Effect<OutcomeOf<R['kind']>, RequestError>;
  /** Attach `host` until the caller's scope closes: it shows notices, and
   *  its `approve` answers the runs' approval requests. A session has one
   *  host at a time; attaching a second while one is attached is a defect. */
  readonly attach: (
    host: SessionHost,
  ) => Effect.Effect<void, never, Scope.Scope>;
}
```

## SessionBatch

Display rows or notices in commit order. `through` is the last commit
examined, even if the interval contains no visible rows.

```ts
interface SessionBatch<Row> {
  readonly rows: readonly Row[];
  readonly through: CommitOrdinal;
}
```

## SessionHistory

Stored runs in one project. Reading or deleting them needs no live subscription.

```ts
interface SessionHistory {
  /** Read the requested records from this session's store. */
  readonly records: RunRecords;
  /** The base64 text of one stored media item, addressed by its digest. */
  readonly readMedia: (media: StoredMedia) => Effect.Effect<string, Error>;
  /** Top-level agent runs, newest first, with their title, status and
   *  continuation. Filter by id prefix before applying the limit to all
   *  matches or just those that can continue ({@link AgentRunQuery}).
   *  Read one run's full setup through `records`. */
  readonly listRuns: (
    query?: AgentRunQuery,
  ) => Effect.Effect<readonly AgentRunListingEntry[], Error>;
  /**
   * Delete one run, or every stored run (`'all'`), each as a `run.delete`
   * request would. A run this session is running is skipped and reported
   * as `active`.
   */
  readonly deleteRuns: (
    target: RunId | 'all',
  ) => Effect.Effect<RunDeletion, Error>;
}
```

## SessionHost

A host attached with {@link Session.attach} presents requests or answers
them through `approve`. Without either, requests that need a person are
denied and a launch with approval-gated `runTools` is refused. Named
plugin tools follow the run's policy. The default `yolo` policy allows
commands and edits without asking. Set `approval: 'ask'` to require review.

```ts
interface SessionHost extends HostInteractions {
  /** Answers each request a run of the session waits on. */
  readonly approve?: ApprovalHandler;
}
```

## SessionOpenError

Why a session's root could not be opened: its database or its reads
failed, or it is open over the other store.

```ts
type SessionOpenError =
  | DatabaseOpenFailed
  | DatabaseReadFailed
  | SessionOptionsConflict;
```

## SessionOptionsConflict

A root's session is already open over the other store (persistent or
in memory), which it keeps: an open asking for the other is refused.

```ts
class SessionOptionsConflict extends Schema.TaggedError<SessionOptionsConflict>()(
  'SessionOptionsConflict',
  { storage: Schema.String, message: Schema.String },
)
```

## Sessions

The process's sessions: one per workspace storage root, through its one
session map.

```ts
class Sessions extends Context.Service<
  Sessions,
  {
    /** The session of `roots`, built now or the one already open; `options`
     *  decide its store. */
    readonly open: (
      roots: WorkspaceRoots,
      options?: OpenOptions,
    ) => Effect.Effect<LocalSession, SessionOpenError>;
    /**
     * Refuse new runs, stop the ones it owns, cascading, and wait for them
     * within the close budget; log the ones still live, flush, release.
     */
    readonly close: (roots: WorkspaceRoots) => Effect.Effect<void>;
    /** A process shutdown's close: every open session at once, under one
     *  deadline. */
    readonly closeAll: Effect.Effect<void>;
    /** The sessions open now. One still opening is left out: the read
     *  never waits on a store being opened. */
    readonly list: Effect.Effect<readonly LocalSession[]>;
    /** Top-level runs across projects, newest first. An open session
     *  answers from its live view. A store that cannot be read is logged
     *  and left out. A limit always includes every live match. */
    readonly projectRuns: (
      query?: ProjectRunQuery,
    ) => Effect.Effect<readonly ProjectRun[], DatabaseReadFailed>;
  }
>()('@texra-ai/worldline/Sessions')
```

## StartInput

What starting a run takes: the start as data (`StartRequestSchema` on
`./schemas`, whose fields say what each takes), and the run's own
tools.

```ts
type StartInput = typeof StartRequestSchema.Type & {
  /** Tools for this run only, made with `defineTool`: offered whatever the
   *  run declares. A resume needs the same tools passed again. */
  readonly runTools?: readonly ITool[];
};
```

## StreamChunkEvent

Text appended to an open stream, or to a tool card's output.

```ts
interface StreamChunkEvent {
  readonly type: 'stream.chunk';
  readonly id: string;
  readonly text: string;
}
```

## StreamEndEvent

A stream ended: nothing more is appended to it. Live, a model's stream
ends so when its attempt failed (a committed response fills the
stream's row instead); read back, when its response committed.

```ts
interface StreamEndEvent {
  readonly type: 'stream.end';
  readonly id: string;
}
```

## StreamStartEvent

A stream opens on its first text: a model's thinking or its answer, live
only. `runEventDraft` returns null for it, as for the chunk and the end.

```ts
interface StreamStartEvent {
  readonly type: 'stream.start';
  readonly id: string;
  readonly kind: StreamKind;
}
```

## ToolsRefused

The tools the caller passed cannot run here: a tool that requires
approval, on a session with no approval handler attached.

```ts
class ToolsRefused extends Schema.TaggedError<ToolsRefused>()(
  'ToolsRefused',
  {
    tools: Schema.Array(Schema.String),
    message: Schema.String,
  },
)
```

## WorkspaceRoots

One workspace's host services: its folder, storage, configuration and
state stores, as the session opened over it holds them.

```ts
interface WorkspaceRoots {
  /** Canonical physical workspace root, or undefined when no folder is open. */
  readonly workspace: string | undefined;
  /**
   * The storage root this process opened (a host's per-user directory, an
   * SDK embedder's `storageDir`): every storage path below derives from it, and
   * the files a person keeps there (the MCP config, their skills and the
   * `AGENTS.md` a workspace without one falls back to) are found in it.
   */
  readonly storageRoot: string;
  /** Application-owned storage for this project's state. Custom hosts must
   * keep this separate from storage directories of earlier releases;
   * session services use this exact root without importing previous state. */
  readonly storage: string;
  /**
   * Cross-workspace global storage root. Process-wide by construction — every
   * host derives it from the one storage root it opened — and carried here
   * rather than as a process-wide value so the storage paths have a single
   * carrier.
   */
  readonly globalStorage: string;
  /** Workspace-scoped configuration (project `.texra/config.json` plus global). */
  readonly config: ConfigProvider;
  /** Workspace-scoped key-value state. */
  readonly workspaceState: StateStore;
  /**
   * Settings shared by every checkout of this workspace's git repository
   * (the catalog's `repoState` slot), in the global database.
   */
  readonly repoState: StateStore;
  /**
   * Process-wide application state: one of the slots the settings catalog
   * resolves a row against (`config`, `workspaceState`, `repoState`,
   * `globalState`).
   * Process-wide by construction like {@link globalStorage}, and carried here
   * rather than as a process-wide value so a caller that has resolved its roots holds
   * every slot. Inside Effect the owner is the `AppState` service.
   */
  readonly globalState: StateStore;
}
```
