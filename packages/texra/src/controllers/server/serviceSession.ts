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
  Result,
  Schema,
  type Scope,
  Stream,
  Record as Records,
  SubscriptionRef,
} from 'effect';
import type { RpcClientError } from 'effect/rpc';

import {
  LaunchRefused,
  RunFailure,
  ToolsRefused,
  type ProjectRun,
  type RunHandle,
  type RunRecords,
  type RunReference,
  type Session,
  type SessionHistory,
  type WorkspaceRoots,
} from '@texra-ai/worldline';
import {
  type ITool,
  StateReadFailed,
  StateWriteFailed,
  type StateStore,
  logFailure,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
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

/** How many times a change to project state keys is tried again while
 *  another writer moves one between its read and its write. */
const STATE_CHANGE_ATTEMPTS = 8;

/**
 * The project's state store (`roots.workspaceState`) as the service holds
 * it: a window in service mode opens no project store of its own. A change
 * is a compare-and-set of its keys in the service, tried again while another
 * writer moves one between the read and the write.
 */
export const serviceProjectState = (
  link: ServiceLink,
  workspace: string,
): StateStore => {
  const call = <A, E>(
    failed: (message: string, cause: Error) => E,
    use: (
      client: ServiceClient,
    ) => Effect.Effect<A, TaskFailed | RpcClientError.RpcClientError>,
  ): Effect.Effect<A, E> =>
    callService(link, failed, (client) =>
      use(client).pipe(
        Effect.catchTag('TaskFailed', (error) =>
          Effect.fail(failed(error.message, error)),
        ),
      ),
    );
  const read = (keys: readonly string[]) =>
    call(
      (message, cause) => new StateReadFailed({ message, cause }),
      (client) =>
        Effect.map(client['state.get']({ workspace, keys }), (stored) =>
          Object.fromEntries(keys.map((key) => [key, stored[key]?.value])),
        ),
    );
  /** `values` as the wire carries them: each JSON, or absent. Anything else
   *  is refused here, as the local store refuses it. */
  const stored = (values: Readonly<Record<string, unknown>>) =>
    Effect.forEach(Object.entries(values), ([key, value]) => {
      const parsed = Schema.decodeUnknownResult(Schema.optional(Schema.Json))(
        value,
      );
      return Result.isSuccess(parsed)
        ? Effect.succeed([key, { value: parsed.success }] as const)
        : Effect.fail(
            new StateWriteFailed({
              message: `State key ${key} was given a value that is not JSON`,
              cause: parsed.failure,
            }),
          );
    }).pipe(Effect.map((entries) => Object.fromEntries(entries)));
  const set = Effect.fn('set')(function* (
    next: Readonly<Record<string, unknown>>,
    ifCurrent: Readonly<Record<string, unknown>> | null,
  ) {
    const nextStored = yield* stored(next);
    const currentStored = ifCurrent === null ? null : yield* stored(ifCurrent);
    return yield* call(
      (message, cause) => new StateWriteFailed({ message, cause }),
      (client) =>
        client['state.set']({
          workspace,
          next: nextStored,
          ifCurrent: currentStored,
        }),
    );
  });
  return {
    get: (key) => Effect.map(read([key]), (values) => values[key]),
    update: (key, value) => Effect.asVoid(set({ [key]: value }, null)),
    modify: (keys, change) => {
      const named = keys.join(', ');
      return Effect.gen(function* () {
        const current = yield* read(keys).pipe(
          Effect.mapError(
            (error) =>
              new StateWriteFailed({ message: error.message, cause: error }),
          ),
        );
        // cast: `read` answers one entry for each of `keys`.
        const result = change(
          current as Readonly<Record<(typeof keys)[number], unknown>>,
        );
        if (Result.isFailure(result)) return yield* Effect.fail(result.failure);
        if (result.success.length === 1) return Option.some(result.success[0]);
        // None: another writer moved a key between the read and the write.
        return (yield* set(result.success[1], current))
          ? Option.some(result.success[0])
          : Option.none();
      }).pipe(
        Effect.repeat({
          times: STATE_CHANGE_ATTEMPTS - 1,
          until: Option.isSome,
        }),
        Effect.flatMap(
          Option.match({
            onSome: Effect.succeed,
            onNone: () =>
              Effect.fail(
                new StateWriteFailed({
                  message: `"${named}" kept changing in the TeXRA service while this window wrote it; try again.`,
                  cause: undefined,
                }),
              ),
          }),
        ),
      );
    },
  };
};

/** A failure of a call to the service, as a run's own. */
const runFailure = (message: string) => new RunFailure({ message });

/** The service's own reason for a start or resume it did not run (it is
 *  shutting down, the project would not open), as the run's failure,
 *  worded `prefix` and its message. What the session's start or resume
 *  failed with passes as itself, for this window to present as it would
 *  its own session's. */
const taskFailed = (prefix: string) => (error: TaskFailed) =>
  Effect.fail(runFailure(`${prefix}${error.message}`));

/** The service already observes the project. A command reading its
 *  records needs neither a second listing nor a live watch. */
export function serviceHistory(
  link: ServiceLink,
  workspace: string,
): SessionHistory {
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
  };
}

/**
 * The session of `workspace` in the service, over this window's `roots`.
 * The view it builds lives for the caller's scope.
 */
export const serviceSession = Effect.fn('serviceSession')(function* (
  link: ServiceLink,
  workspace: string,
  roots: WorkspaceRoots,
): Effect.fn.Return<Session, never, Scope.Scope> {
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
  type Connection = Stream.Success<typeof link.connections>;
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
      // Report a shared watch's failure once, before broadcasting it.
      Stream.tapErrorTag(
        ['TaskFailed', 'RpcClientError'],
        logFailure(CHANNEL, `The TeXRA service stopped sending ${workspace}`),
      ),
    );
  // The host and pages without a selected transcript need the same
  // listing. A new service connection can give this window different
  // control, so never replay from an earlier connection.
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
    read: (
      source: ReturnType<typeof watch>,
      client: ServiceClient | null,
    ) => Stream.Stream<readonly SessionViewInput[]>,
  ) =>
    Stream.suspend(() => {
      let { cursor, revision } = subscription;
      const positions = new Map(
        subscription.aggregates.map(({ id, fromSeq }) => [id, fromSeq]),
      );
      return connections.pipe(
        Stream.flatMap((state) => {
          if ('away' in state)
            return read(Stream.fail(failedCall(state.away)), null);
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
          const source = positions.size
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
              );
          return read(source, state.client);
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
  // Only the session's own watch confirms a start or result. A slow or closed
  // window can have a separate watch at a different cursor.
  const watching = yield* SubscriptionRef.make<
    | ({ client: ServiceClient | null } & (
        | { historyId: string }
        | { reason: string }
      ))
    | null
  >(null);
  const view = yield* openSessionView((subscription) =>
    inputs(subscription, (source, client) =>
      source.pipe(
        Stream.tap((batch) => {
          const first = batch[0];
          if (first?._tag !== 'local' || !first.historyId) return Effect.void;
          const prior = SubscriptionRef.getUnsafe(watching);
          if (
            prior?.client === client &&
            'historyId' in prior &&
            prior.historyId === first.historyId
          )
            return Effect.void;
          return SubscriptionRef.set(watching, {
            client,
            historyId: first.historyId,
          });
        }),
        Stream.catch((error) =>
          Stream.fromEffectDrain(
            SubscriptionRef.set(watching, { client, reason: error.message }),
          ),
        ),
      ),
    ),
  );
  yield* Effect.addFinalizer(() =>
    SubscriptionRef.set(watching, {
      client: null,
      reason: 'The TeXRA session closed.',
    }),
  );
  const watchStopped = (historyId: string) =>
    Stream.runForEach(SubscriptionRef.changes(watching), (status) => {
      if (!status || ('historyId' in status && status.historyId === historyId))
        return Effect.void;
      // A new connection can answer before its first replay. The prior
      // socket's view cannot confirm or reject that answer.
      return Effect.flatMap(link.get, (current) =>
        !status.client || current.client === status.client
          ? Effect.fail(
              runFailure('reason' in status ? status.reason : HISTORY_REPLACED),
            )
          : Effect.void,
      );
    });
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
  // started or sent, even when the answer wins that race.
  const applied = (at: TaskStarted['activation'], historyId: string) => {
    const current = view.current();
    if (current.historyId === historyId && current.cursor >= at)
      return Effect.void;
    return Effect.raceFirst(
      watchStopped(historyId),
      view.applied(at, historyId),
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
          historyId && 'cursor' in outcome && outcome.cursor !== undefined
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
    // Keep the received end across interruptions. A later reader can
    // wait on a recovered watch even if an earlier watch failed.
    const answer = yield* Effect.cached(
      Effect.forkIn(answered(started), scope),
    );
    return {
      runId: started.runId,
      activation: started.activation,
      result: answer.pipe(
        Effect.flatMap(Fiber.join),
        Effect.flatMap(({ at, ...end }) =>
          Effect.as(applied(at, historyId), end),
        ),
      ),
    };
  });
  /** A start or resume naming a window's own tools is refused: the service
   *  runs its own, so a run continued with them would wait on a tool no
   *  one serves. */
  const windowTools = (
    tools: readonly ITool[] | undefined,
  ): ToolsRefused | undefined =>
    tools === undefined || tools.length === 0
      ? undefined
      : new ToolsRefused({
          message: `The TeXRA service cannot run a window's own tools: ${tools.map((tool) => tool.definition.name).join(', ')}`,
        });
  return {
    ...serviceHistory(link, workspace),
    roots,
    view: {
      ...view,
      // Each connection reports its own failure above. A window follows
      // the next one and displays the reason for a lost link separately.
      watch: (subscription) =>
        inputs(subscription, (source) => Stream.ignore(source)),
    },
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
    // The notices; a window's editor and previews are its own attachment.
    // An approval handler is a defect here: the service's windows answer
    // its prompts, so a handler would be asked nothing.
    attach: (host) =>
      host.approve === undefined
        ? attachWindowHost(link, workspace, { emit: host.emit })
        : Effect.die(
            new Error(
              "approve handlers are not supported on a service-backed session; the service's windows answer prompts",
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
