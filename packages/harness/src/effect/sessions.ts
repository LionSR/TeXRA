/**
 * The public shapes of `@texra-ai/worldline`'s sessions and runs: what an
 * embedder or a host composes the process from, the {@link Session} it
 * holds for one root, and the {@link Run} it holds for one run. The
 * `Sessions` service that opens them is `processLayer.ts`'s; the programs
 * behind them are `sessionPrograms.ts`'s.
 */

import type { PluginToolServices } from '@tools/toolServices';
import type { ITool } from '@tools/core/ToolTypes';
import type {
  HostInteractions,
  Notices,
} from '@agent/runtime/HostInteractions';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import type { AgentPlatform } from '@platform/agentPlatform';
import type { AgentEvent } from '@shared/session/agentEvent';
import type {
  CommitOrdinal,
  DisplayRow,
  RequestDecision,
  RunEnd,
  RunId,
  StoredMedia,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import type { SessionBatch } from '@shared/session/sessionEvents';
import type { RequestError } from '@shared/session/runtimeRequest';
import type { RunDeletion, RunRecords } from '@shared/session/storeReads';
import type {
  OutcomeOf,
  RuntimeCommand,
  StartRequestSchema,
} from '@shared/session/runtimeRequest';
import type {
  AgentRunListingEntry,
  AgentRunQuery,
  PendingRequest,
  SessionView,
} from '@shared/session/sessionView';
import type {
  LiveSessionView,
  WatchSession,
} from '@shared/session/sessionViews';
import type { HostSkillOptions } from '@skills/skillSources';
import type { Plugin } from '@tools/plugins';
import type { Effect, Stream, Scope } from 'effect';
import type { ClientIdentity } from '@texra-ai/llm/node';

import type { LaunchError, ResumeRefused, RunFailure } from './errors.js';
import type { HeldRun } from './sessionReads.js';

/** What an embedder composes the process from: its platform, its plugins
 *  (the harness's built-ins among them), the app it is, and its skill
 *  sources, without which it discovers no skills. The setting rows its
 *  plugins read travel with the platform's config (`ConfigProvider.catalog`). */
export interface Composition {
  readonly platform: AgentPlatform;
  readonly plugins: readonly Plugin[];
  /** The app the process signs in and sends model requests as: OpenAI shows
   *  its `name` for a ChatGPT sign-in, and its `id` attributes a Grok
   *  sign-in, namespaces a ChatGPT plan's tools and is the client name an
   *  MCP server is told. */
  readonly client: ClientIdentity;
  readonly skills?: HostSkillOptions;
}

/**
 * A host's answer to each request a run of the session waits on: an
 * approval, or a denial with its reason. The session gives it to the
 * waiting call through the same `request.decide` a {@link Session.request}
 * sends. A handler that
 * fails, throws, or answers with a decision the request's kind does not
 * take is a denial, with the cause logged; it may take as long as it needs.
 */
export type ApprovalHandler = (
  request: PendingRequest,
) => Effect.Effect<RequestDecision, Error>;

/**
 * A host attached with {@link Session.attach} presents notices and answers
 * requests through `approve`. On a session nobody answers from its view
 * (`answeredFromView`), a host without `approve` answers nothing: requests
 * that need a person are denied, a launch with approval-gated `runTools` is
 * refused, and a plugin's approval-gated tool is not offered to a run whose
 * policy would ask. The default `yolo` policy allows commands and edits
 * without asking. Set `approval: 'ask'` to require review.
 */
export interface SessionHost extends HostInteractions {
  /** Answers each request a run of the session waits on. */
  readonly approve?: ApprovalHandler;
}

/** What starting a run takes: the start as data (`StartRequestSchema` on
 *  `./schemas`, whose fields say what each takes), and the run's own
 *  tools. */
export type StartInput = typeof StartRequestSchema.Type & {
  /** Tools for this run only, made with `defineTool`: offered whatever the
   *  run declares, and served the services a plugin's tools are. A resume
   *  needs the same tools passed again. */
  readonly runTools?: readonly ITool<Error, PluginToolServices>[];
};

/** What a resume takes besides the run's id: the same custom tools the
 *  run was started with, whether it stays open for follow-ups, and the
 *  provider keys of the environment it resumes from. */
export type ResumeInput = Pick<
  StartInput,
  'runTools' | 'interactive' | 'apiKeys'
>;

/** What a project has left to do once {@link LocalSession.resumePending} has
 *  resumed its runs. */
export interface PendingWork {
  /** A run works in this process, which ending would cut. */
  readonly working: boolean;
  /** When the next run goes on by itself, in epoch milliseconds: a note it
   *  wrote itself for later (`wake`), or a turn to send again. Undefined when
   *  none waits for a time still to come. */
  readonly nextAt: number | undefined;
}

/** An activation and its result, whether it runs here or in the background service. */
export interface RunHandle {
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

/** An activation in the session that owns its history. */
export interface Run extends RunHandle {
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

/** Stored runs in one project. Reading or deleting them needs no live subscription. */
export interface SessionHistory {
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

/** One workspace's runs, the view of them, its store's records, and the
 *  hosts attached to it. `Sessions.open` gives the {@link LocalSession}
 *  this process holds; a window connected to a background process holds a
 *  plain `Session`, whose members that process answers. */
export interface Session<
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
   *  (`OutcomeOf`) or a {@link RequestError}. A message sent and a fork made
   *  are in the view once answered. A decision a request's kind does not
   *  take is `Rejected`. */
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

/**
 * A session this process holds, as `Sessions.open` returns it: everything
 * a {@link Session} has, plus the runs this process is running, its store's
 * positions and its notices.
 */
export interface LocalSession extends Session<Run> {
  /** Where opening moved a damaged store before it started a fresh one;
   *  tell the person once. Null when it moved none. */
  readonly storeMovedAside: string | null;
  readonly view: Session['view'] & {
    /** Identifies this store across reopens and repairs. */
    readonly historyId: string;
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
  /**
   * Resume every run that has something to do with nobody asking: one cut
   * while it worked, one with a message to read, one whose time to go on has
   * come. Each goes on as it was started, open for messages or not. Answers
   * what is left, for a host whose process can end at any time and that
   * starts it again itself (a Durable Object's alarm, a scheduled job): keep
   * the process while a run is `working`, otherwise come back at `nextAt`.
   *
   * What waits for a person is left alone: a run they stopped, a
   * conversation between turns. A run that cannot go on is logged at warn and
   * keeps no other waiting. `input` goes to each resume, as for
   * {@link Session.resume}.
   */
  readonly resumePending: (
    input?: Omit<ResumeInput, 'interactive'>,
  ) => Effect.Effect<PendingWork>;
  /**
   * For a host whose process stays up: resume each conversation that goes on
   * by itself at a time still to come (a note it wrote itself for later, a
   * turn to send again once its plan's limit resets) and that no process
   * drives, so its loop here waits for that time. Opening a project starts
   * no turn: a time already past, a message or a cut turn waits for a person.
   * Not waited for: each resume runs in the caller's scope, and one that
   * cannot go on is logged at warn and keeps its note or its failed turn.
   */
  readonly continueWaiting: Effect.Effect<void, never, Scope.Scope>;
  /** The run `runId` if this process is running it. */
  readonly held: (runId: RunId) => HeldRun | undefined;
  /** Why `runId` would refuse to switch to `model`: the sentence a
   *  `run.model` request would fail with now, decided the same way whether
   *  its loop runs here or nobody runs it. Undefined when it would take it. */
  readonly modelSwitchRejection: (
    runId: RunId,
    model: string,
  ) => Effect.Effect<string | undefined>;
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
