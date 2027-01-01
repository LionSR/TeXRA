/**
 * A window's session held by the background service: the `Session` a
 * window drives when its runs run in `texra service run`. Starts, resumes and
 * requests are procedures of the service, so this window writes nothing to
 * the run history; the view it reads run state from is the service's
 * listing applied here, and a watch is the service's feed, read back as the
 * view inputs it carries.
 */
import {
  selectedRunOf,
  RUN_RECORDS,
  Rejected,
  type OutcomeSchema,
  type RunView,
  type SessionListing,
  type TranscriptView,
  transcriptOf,
} from '@texra-ai/worldline/schemas';
import {
  Cause,
  Effect,
  Fiber,
  Option,
  Predicate,
  RcMap,
  Schedule,
  type Scope,
  Stream,
  Record as Records,
  SubscriptionRef,
} from 'effect';
import type { RpcClientError } from 'effect/rpc';

import {
  LaunchRefused,
  RunFailure,
  type ProjectRun,
  type RunHandle,
  type RunRecords,
  type RunReference,
  type Session,
  type StartInput,
  type WorkspaceRoots,
} from '@texra-ai/worldline';
import { logFailure, withLogChannel } from '@texra-ai/worldline/plugins';
import {
  writeFileIfUnchanged,
  type WriteProjectFile,
} from '@texra/controllers/session/projectFileWrite';

import { attachWindowHost } from './windowHost';
import {
  environmentApiKeys,
  linkedClient,
  requestOnService,
  ServiceUnavailable,
  type ServiceClient,
  type Linked,
  type ServiceLink,
} from './client';
import { readsOf } from '@texra/controllers/session/SessionFramer';
import {
  HISTORY_REPLACED,
  TaskFailed,
  type TaskStarted,
  WATCH_END_DEADLINE,
} from './protocol';
import {
  openSessionView,
  sessionViews,
  type SessionViewInput,
  type SessionSubscription,
} from '@texra-ai/worldline/transcript';

const CHANNEL = 'serviceSession';

/** How often a window asks again for a project's feed that failed while the
 *  service is connected, as while another process holds the project. */
const WATCH_AGAIN = Schedule.spaced('1 second');

/** What a window sees of its project: the service's feed of `historyId`
 *  through `client`, or nothing and why, as the window says it. `lasting`:
 *  nothing here brings the feed back. */
export type Watched =
  | { readonly client: ServiceClient; readonly historyId: string }
  | {
      readonly client: null;
      readonly away: string;
      readonly lasting: boolean;
    };

/** A project's session held by the service. */
export interface ServiceSession extends Session {
  /** The one status of this window's view, at each change. */
  readonly watched: Stream.Stream<Watched>;
}

const isRpcClientError = (
  error: unknown,
): error is RpcClientError.RpcClientError =>
  Predicate.isTagged(error, 'RpcClientError');

/**
 * A call through `link`'s client now, its failures to reach an answer
 * worded once: a call made while the link holds none fails `failed` with
 * why it holds none, and a failed transport with what it said. The
 * service's own rejections pass through as the classes it failed with.
 */
const callService = <A, E, F>(
  link: ServiceLink,
  failed: (message: string, cause: Error) => F,
  use: (
    client: ServiceClient,
  ) => Effect.Effect<A, E | RpcClientError.RpcClientError>,
): Effect.Effect<A, E | F> =>
  linkedClient(link).pipe(
    Effect.mapError((away) => failed(away.message, away)),
    Effect.flatMap(use),
    Effect.mapError((error) =>
      isRpcClientError(error)
        ? failed(`The TeXRA service did not answer: ${error.message}`, error)
        : error,
    ),
  );

/** A failure to reach an answer: the link holds no service, or the
 *  service did not answer. */
const failedCall = (reason: string) => new ServiceUnavailable({ reason });

/**
 * A project file's write as a window of the service makes it
 * (`GuiSession.writeFile`): the service's, where the project's tasks write,
 * so the write and a task's edit of the file take one write lane. While the
 * link holds no service, or the service does not answer, the write runs in
 * this process instead, so a save never waits on the link; the file then has
 * two writers until the link is back, which is said at warn here and by the
 * window's offline banner.
 */
export const serviceFileWrite =
  (link: ServiceLink): WriteProjectFile =>
  (path, contents, expected) =>
    callService(link, failedCall, (client) =>
      client['file.write']({ path, contents, expected }),
    ).pipe(
      Effect.catchTag('ServiceUnavailable', (away) =>
        Effect.logWarning(
          `Writing ${path} in this window's process, where an edit of it by a task in the TeXRA service is not seen: ${away.message}`,
        ).pipe(
          withLogChannel(CHANNEL),
          Effect.andThen(writeFileIfUnchanged(path, contents, expected)),
        ),
      ),
    );

/** A failure of a call to the service, as a run's own. */
const runFailure = (message: string) => new RunFailure({ message });

/** The service's own reason for a start or resume it did not run (it is
 *  shutting down, the project would not open), as the run's failure,
 *  worded `prefix` and its message. What the session's start or resume
 *  failed with passes as itself, for this window to present as it would
 *  its own session's. */
const taskFailed = (prefix: string) => (error: TaskFailed) =>
  Effect.fail(runFailure(`${prefix}${error.message}`));

/**
 * The session of `workspace` in the service, over this window's `roots`.
 * The view it builds lives for the caller's scope.
 */
export const serviceSession = Effect.fn('serviceSession')(function* (
  link: ServiceLink,
  workspace: string,
  roots: WorkspaceRoots,
): Effect.fn.Return<ServiceSession, never, Scope.Scope> {
  // A transient disconnect leaves reads pending until the next client.
  // A lasting one must also reach readers waiting for a particular commit.
  const connections = link.changes.pipe(
    Stream.filter((state) => !('away' in state) || state.lasting),
  );
  // A socket error and the disconnect signal can arrive together.
  // Resume a read only if the connection actually ended. A rejection
  // from the service or an error on a live connection must surface.
  const whileConnected =
    (lost: Effect.Effect<void>) =>
    <A, E>(source: Stream.Stream<A, E>) =>
      source.pipe(
        Stream.interruptWhen(lost),
        // A retiring server can interrupt the RPC before its socket closes.
        // If it stays connected, only this read failed. Do not wait for
        // another connection or interrupt a different project's reads.
        Stream.catchCauseIf(Cause.hasInterruptsOnly, () =>
          Stream.fromEffectDrain(
            lost.pipe(
              Effect.timeout(WATCH_END_DEADLINE),
              Effect.mapError(
                () =>
                  new TaskFailed({
                    message: 'The TeXRA service interrupted a read.',
                  }),
              ),
            ),
          ),
        ),
        Stream.catch((error) =>
          isRpcClientError(error)
            ? Stream.fromEffectDrain(Effect.raceFirst(lost, Effect.fail(error)))
            : Stream.fail(error),
        ),
      );
  type Connection = Extract<Linked, { readonly lost: Effect.Effect<void> }>;
  const watch = (
    { client, lost }: Connection,
    subscribe: SessionSubscription,
  ) =>
    client['task.watch']({ workspace, subscribe }).pipe(
      readsOf,
      // A service closes its watch before its socket. Release waits for
      // any undelivered commit, but keep listening for the next service.
      Stream.onEnd(
        Effect.failSync(() =>
          failedCall('The TeXRA service stopped sending project updates.'),
        ),
      ),
      whileConnected(lost),
    );
  // The host and pages without a selected transcript need the same
  // listing. A new service connection may hold another history, so never
  // replay from an earlier connection.
  const listings = yield* RcMap.make({
    lookup: (args: Parameters<typeof watch>) =>
      watch(...args).pipe(
        Stream.zipWithIndex,
        Stream.broadcast({ capacity: 2, replay: 1, strategy: 'sliding' }),
      ),
  });
  // Read connections in order. Switching on the next client can interrupt
  // a buffered batch after recording its cursor but before handing it on.
  const inputs = (
    subscription: SessionSubscription,
    told: (
      status: Watched,
      /** The failure behind a feed that stopped. */
      cause?: unknown,
    ) => Effect.Effect<void> = () => Effect.void,
  ) =>
    Stream.suspend(() => {
      let { cursor, revision } = subscription;
      const positions = new Map(
        subscription.aggregates.map(({ id, fromSeq }) => [id, fromSeq]),
      );
      return link.changes.pipe(
        Stream.flatMap((state) => {
          if ('away' in state) return Stream.fromEffectDrain(told(state));
          const next = () => ({
            cursor,
            revision,
            aggregates: Array.from(positions, ([id, fromSeq]) => ({
              id,
              fromSeq,
            })),
          });
          // Never hold the host behind a slow page. If a reader joins
          // late or misses a read, it continues independently from the
          // last complete batch delivered to it.
          let missed = false;
          return Stream.suspend(() =>
            positions.size
              ? watch(state, next())
              : Stream.unwrap(RcMap.get(listings, [state, next()])).pipe(
                  Stream.takeWhile(([, sequence], index) => {
                    missed = sequence !== index;
                    return !missed;
                  }),
                  Stream.map(([batch]) => batch),
                  Stream.concat(
                    Stream.suspend(() =>
                      missed ? watch(state, next()) : Stream.empty,
                    ),
                  ),
                ),
          ).pipe(
            Stream.tap((batch) => {
              const first = batch[0];
              return first?._tag === 'local' && first.historyId
                ? told({ client: state.client, historyId: first.historyId })
                : Effect.void;
            }),
            Stream.tapError((error) =>
              told(
                { client: null, away: error.message, lasting: false },
                error,
              ),
            ),
            // The service is there and the project's feed is not: another
            // process may hold the project until it exits.
            Stream.retry(WATCH_AGAIN),
            // The schedule never ends, so no failure passes it.
            Stream.orDie,
            Stream.interruptWhen(state.lost),
          );
        }),
        // Only a whole read delivered downstream can advance the next
        // connection.
        Stream.tap((batch) =>
          Effect.sync(() => {
            const before = cursor;
            const last = batch.at(-1);
            if (last?._tag === 'drained') cursor = last.cursor;
            const first = batch[0];
            if (first?._tag === 'local' && revision !== first.revision) {
              revision = first.revision;
              for (const id of positions.keys()) positions.set(id, 0);
            }
            if (!positions.size) return;
            for (const input of batch) {
              if (input._tag !== 'event') continue;
              const { aggregateId, seq, type, commit } = input.event;
              const held = positions.get(aggregateId);
              if (held === undefined) continue;
              // A new start invalidates the old run's position. Otherwise
              // only the transcript advances it, never the listing.
              if (
                (type === 'run.start' && before > 0 && commit > before) ||
                (input.read !== 'listing' && seq >= held)
              )
                positions.set(aggregateId, seq + 1);
            }
          }),
        ),
      );
    });
  // Only the session's own watch says what this window sees. A page can have
  // a separate watch at a different cursor.
  const watching = yield* SubscriptionRef.make<Watched | null>(null);
  const watched = SubscriptionRef.changes(watching).pipe(
    Stream.filter((status) => status !== null),
  );
  const view = yield* openSessionView((subscription) =>
    inputs(subscription, (status, cause) =>
      Effect.gen(function* () {
        const prior = yield* SubscriptionRef.get(watching);
        if (
          status.client !== null &&
          prior?.client === status.client &&
          prior.historyId === status.historyId
        )
          return;
        if (
          'away' in status &&
          !(prior && 'away' in prior && prior.away === status.away)
        )
          yield* logFailure(
            CHANNEL,
            `This window does not see ${workspace}`,
          )(cause ?? status.away);
        yield* SubscriptionRef.set(watching, status);
      }),
    ),
  );
  yield* Effect.addFinalizer(() =>
    SubscriptionRef.set(watching, {
      client: null,
      away: 'The TeXRA session closed.',
      lasting: true,
    }),
  );
  const scope = yield* Effect.scope;
  /** Repeat an interrupted read, never a start or a read that already
   * returned its end. Only a pending view can then hold the answer. */
  const answered = (started: TaskStarted) =>
    connections.pipe(
      Stream.flatMap((state) =>
        'away' in state
          ? Stream.fail(runFailure(state.away))
          : Stream.fromEffect(
              state.client['task.result']({ workspace, ...started }),
            ).pipe(
              whileConnected(state.lost),
              Stream.mapError((error) => runFailure(error.message)),
            ),
      ),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    );
  // An answer and the listing arrive independently. A window sees what it
  // started or sent, even when the answer wins that race. The service took it
  // either way, so a feed that fails from now on, or for good, ends the wait
  // and fails nothing: the view shows the run once the feed is back. Only a
  // run whose history is gone is lost.
  const applied = (at: TaskStarted['activation'], historyId: string) => {
    const current = view.current();
    if (current.historyId === historyId && current.cursor >= at)
      return Effect.void;
    const replaced = watched.pipe(
      Stream.zipWithIndex,
      // A new connection can answer before its first replay, so the prior
      // connection's history says nothing of it.
      Stream.filterEffect(([status, index]) =>
        'away' in status
          ? Effect.succeed(status.lasting || index > 0)
          : Effect.map(
              link.get,
              ({ client }) =>
                client === status.client && status.historyId !== historyId,
            ),
      ),
      Stream.runHead,
      Effect.flatMap((ended) =>
        Option.isSome(ended) && 'historyId' in ended.value[0]
          ? Effect.fail(runFailure(HISTORY_REPLACED))
          : Effect.void,
      ),
    );
    return Effect.raceFirst(
      replaced,
      Effect.asVoid(view.applied(at, historyId)),
    );
  };
  const request: Session['request'] = (runtimeRequest) =>
    Effect.suspend(() => {
      const { historyId } = view.current();
      return callService(
        link,
        (reason) => new Rejected({ reason }),
        (client) => requestOnService(client, workspace, runtimeRequest),
      ).pipe(
        // The service took the request, whatever becomes of the watch.
        Effect.tap((outcome: typeof OutcomeSchema.Type) =>
          historyId && 'cursor' in outcome
            ? Effect.ignore(applied(outcome.cursor, historyId))
            : Effect.void,
        ),
      );
    });
  /** The service names one activation. A later resume has its own result. */
  const runOf = Effect.fn('runOf')(function* (
    started: TaskStarted,
  ): Effect.fn.Return<RunHandle, RunFailure> {
    const { historyId } = started;
    yield* applied(started.activation, historyId);
    // Keep the received end across interruptions.
    const answer = yield* Effect.cached(
      Effect.forkIn(answered(started), scope),
    );
    return {
      runId: started.runId,
      activation: started.activation,
      result: answer.pipe(
        Effect.flatMap(Fiber.join),
        Effect.flatMap(({ at, ...end }) =>
          Effect.as(Effect.ignore(applied(at, historyId)), end),
        ),
      ),
    };
  });
  /** A start or resume naming a window's own tools is refused: the service
   *  runs its own, so a run continued with them would wait on a tool no
   *  one serves. */
  const windowTools = (
    tools: StartInput['runTools'],
  ): LaunchRefused | undefined =>
    tools === undefined || tools.length === 0
      ? undefined
      : new LaunchRefused({
          message: `The TeXRA service cannot run a window's own tools: ${tools.map((tool) => tool.definition.name).join(', ')}`,
        });
  /** One of `Session`'s store reads, answered by the service's session. */
  const read = <A>(
    call: (
      client: ServiceClient,
    ) => Effect.Effect<A, TaskFailed | RpcClientError.RpcClientError>,
  ) => callService(link, failedCall, call);
  return {
    records: {
      // Each method uses the procedure for its own answer schema.
      ...(Records.map(
        RUN_RECORDS,
        (_, member) => (run: RunReference) =>
          read<unknown>((client) =>
            client[`records.${member}`]({ workspace, run }),
          ),
      ) as Omit<RunRecords, 'readMessages'>),
      readMessages: (run, query) =>
        read((client) =>
          client['records.readMessages']({ workspace, run, query }),
        ),
    },
    readMedia: (media) =>
      read((client) => client['session.readMedia']({ workspace, media })),
    listRuns: (query = {}) =>
      read((client) => client['session.listRuns']({ workspace, query })),
    deleteRuns: (target) =>
      read((client) => client['session.deleteRuns']({ workspace, target })),
    roots,
    view: {
      ...view,
      watch: (subscription) => inputs(subscription),
    },
    watched,
    request,
    start: ({ runTools, ...start }) => {
      if (!('config' in start))
        // The service takes a host's whole configuration.
        return Effect.fail(
          new LaunchRefused({ message: 'A service task needs its config.' }),
        );
      const refused = windowTools(runTools);
      if (refused) return Effect.fail(refused);
      return callService(link, runFailure, (client) =>
        client['task.start']({
          workspace,
          start: { ...start, apiKeys: start.apiKeys ?? environmentApiKeys() },
        }).pipe(
          Effect.catchTag(
            'TaskFailed',
            taskFailed('The TeXRA service could not start the task: '),
          ),
        ),
      ).pipe(Effect.flatMap(runOf));
    },
    resume: (runId, input) => {
      const refused = windowTools(input?.runTools);
      if (refused) return Effect.fail(refused);
      return callService(link, runFailure, (client) =>
        client['task.resume']({
          workspace,
          runId,
          apiKeys: input?.apiKeys ?? environmentApiKeys(),
        }).pipe(Effect.catchTag('TaskFailed', taskFailed(''))),
      ).pipe(Effect.flatMap(runOf));
    },
    // The notices; a window's editor is its own attachment. An
    // answer handler is a defect here: the service's windows answer its
    // questions, so a handler would be asked nothing.
    attach: (host) =>
      host.answer === undefined
        ? attachWindowHost(watched, workspace, { emit: host.emit })
        : Effect.die(
            new Error(
              "answer handlers are not supported on a service-backed session; the service's windows answer questions",
            ),
          ),
  };
});

/**
 * Follow one task on the given connection. An attachment has a fixed
 * subscription and ends with the service or the task's removal. Both the
 * terminal UI and headless output see a run only after its complete replay.
 */
export function watchTask(
  client: ServiceClient,
  task: ProjectRun,
): Stream.Stream<
  {
    readonly listing: SessionListing;
    readonly run: RunView;
    readonly transcript: TranscriptView;
    readonly inputs: readonly SessionViewInput[];
  },
  ServiceUnavailable
> {
  const { workspace, runId } = task;
  const stopped = (reason: string) =>
    new ServiceUnavailable({
      reason: `The TeXRA service stopped sending task ${runId}: ${reason}`,
    });
  return client['task.watch']({
    workspace,
    subscribe: {
      cursor: 0,
      aggregates: [{ id: runId, fromSeq: 0 }],
    },
  }).pipe(
    readsOf,
    Stream.mapError((error) => stopped(error.message)),
    Stream.concat(Stream.fail(stopped('the service closed the watch.'))),
    sessionViews,
    Stream.mapEffect(({ view, inputs }) => {
      const { listing } = view;
      const run = selectedRunOf(view, task);
      // A single batch can remove the task and reuse its id. Check the
      // complete read before exposing even the raw terminal output.
      if (!run)
        return Effect.fail(
          new ServiceUnavailable({
            reason: 'The task is no longer in its project.',
          }),
        );
      const transcript = transcriptOf(view, runId);
      return transcript
        ? Effect.succeed({ listing, run, transcript, inputs })
        : Effect.fail(stopped('the task replay omitted its transcript.'));
    }),
  );
}
