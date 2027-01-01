import {
  Cause,
  Context,
  DateTime,
  Duration,
  Effect,
  Fiber,
  Layer,
  Option,
  Predicate,
  Queue,
  Result,
  Schedule,
  Schema,
  Struct,
} from 'effect';
import { HttpClient, HttpClientError, HttpClientRequest } from 'effect/http';

import { UsageLog, UsageRecordSchema } from '@texra-ai/worldline/host';
import {
  cappedBackoff,
  randomizedExponentialBackoff,
  Settings,
  withLogChannel,
  type AppState,
  type ConfigProvider,
} from '@texra-ai/worldline/plugins';
import { envFlag } from '@texra-ai/worldline/node';
import {
  formatResultCount,
  formatWordList,
  toErrorMessage,
  NonNegativeIntSchema,
} from '@texra-ai/worldline/schemas';
import { CLOUD_FUNCTIONS, readOrCreateInstallId } from '@texra/cloud';
import { TELEMETRY_ENABLED_SETTING } from '@texra/shared/settings/texraSettings';

const CHANNEL = 'UsageLogService';

const USAGE_LOG_ENDPOINT = `${CLOUD_FUNCTIONS}/log-usage-v2`;

/**
 * One entry of the `log-usage-v2` edge function's batch: the harness's record
 * of a call, its run id as `streamId`, and what this host stamps. Each entry
 * is checked against it before queueing, and the edge function must accept
 * everything this schema accepts.
 */
const UsageLogEntrySchema = UsageRecordSchema.mapFields(
  Struct.omit(['runId']),
).mapFields(
  Struct.assign({
    timestamp: Schema.String.check(
      Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/, {
        expected: 'a UTC ISO 8601 date-time',
      }),
    ),
    streamId: Schema.optional(Schema.NonEmptyString),
    extensionVersion: Schema.optional(Schema.NonEmptyString),
    editorType: Schema.optional(Schema.NonEmptyString),
  }),
);

export type UsageLogEntry = typeof UsageLogEntrySchema.Type;

/** The edge function's answer to a batch. */
const UsageLogResponseSchema = Schema.Union([
  Schema.Struct({
    success: Schema.Literal(true),
    accepted: NonNegativeIntSchema,
  }),
  Schema.Struct({
    success: Schema.Literal(false),
    error: Schema.optional(Schema.String),
    /** The edge's stable rejection code (`BATCH_REJECTED`, `INVALID_JSON`). */
    errorCode: Schema.optional(Schema.String),
    /** Only an explicit false: the endpoint will never accept this batch. */
    retryable: Schema.optional(Schema.Boolean),
    /** The fields a rejected batch failed on, without their values. */
    issues: Schema.optional(
      Schema.Array(
        Schema.Struct({
          path: Schema.Array(Schema.String),
          message: Schema.String,
        }),
      ),
    ),
  }),
]);

type UsageLogRejection = Extract<
  typeof UsageLogResponseSchema.Type,
  { success: false }
>;

const rejectionReason = (rejection: UsageLogRejection): string => {
  const cause =
    [rejection.errorCode, rejection.error]
      .filter(Predicate.isNotUndefined)
      .join(': ') || 'no reason given';
  const issues = (rejection.issues ?? []).map(
    ({ path, message }) => `${path.join('.')}: ${message}`,
  );
  return issues.length > 0 ? `${cause} (${issues.join('; ')})` : cause;
};

const decodeEntry = Schema.decodeUnknownResult(UsageLogEntrySchema);

const MAX_QUEUE_SIZE = 1000;
/** A queue this long asks for a flush before the periodic one. */
const BATCH_SIZE = 10;
/** The periodic flush, and the first wait between retries. */
export const FLUSH_INTERVAL = Duration.seconds(30);
const REQUEST_TIMEOUT = Duration.seconds(10);
const DISPOSE_WARNING_TIMEOUT_MS = 5000;
/** The longest wait between retries of an undelivered batch. */
const MAX_RETRY_DELAY = Duration.minutes(30);

/**
 * Environment variables that switch usage logging off without editing config:
 * ours, and the cross-tool console convention. Either one overrides a stored
 * `true`, never the reverse, so neither can force logging back on.
 */
const TELEMETRY_OPT_OUT_ENV_VARS = [
  'TEXRA_NO_TELEMETRY',
  'DO_NOT_TRACK',
] as const;

/** The opt-out variables as a person sets them, for the surfaces that say
 *  how to turn usage logging off. */
export const USAGE_LOGGING_ENV_OPT_OUT = formatWordList(
  TELEMETRY_OPT_OUT_ENV_VARS.map((name) => `${name}=1`),
  'or',
);

/** The variable that opts usage logging out, in the process's environment
 *  or in the recording run's `env` (without one, the environment the caller
 *  runs under). Either one suffices, so a project can never turn it back on.
 *  The process's is read live from `process.env`, so the kill switch holds
 *  before any runtime is built. */
const telemetryOptOutEnvVar = Effect.fnUntraced(function* (
  env?: Readonly<Record<string, string | undefined>>,
) {
  const found = yield* Effect.findFirst(
    TELEMETRY_OPT_OUT_ENV_VARS,
    Effect.fnUntraced(function* (name) {
      return (yield* envFlag(name, process.env)) || (yield* envFlag(name, env));
    }),
  );
  return Option.getOrUndefined(found);
});

/**
 * The user's consent in the workspace `config` is of, read live on each queue
 * and send, so turning the setting off takes effect at once and also drops
 * the rounds still queued.
 */
const isTelemetryEnabledBySetting = Effect.fnUntraced(function* (
  config: ConfigProvider,
  env?: Readonly<Record<string, string | undefined>>,
): Effect.fn.Return<boolean> {
  if (yield* telemetryOptOutEnvVar(env)) return false;
  // A project file may opt out but never opt in (the row's `projectValue`),
  // and a value that is not a boolean reads as off (its `invalidValue`).
  return Settings.get(config, TELEMETRY_ENABLED_SETTING);
});

/** Why usage logging is off, or `null` when it is on. */
export type UsageLoggingOptOut =
  | { readonly source: 'environment'; readonly envVar: string }
  | { readonly source: 'setting' }
  | null;

/** The opt-out for surfaces that report what TeXRA is doing (`texra doctor`),
 *  from the same gate the send path uses. */
export const usageLoggingOptOut = Effect.fnUntraced(function* (
  config: ConfigProvider,
): Effect.fn.Return<UsageLoggingOptOut> {
  const envVar = yield* telemetryOptOutEnvVar();
  if (envVar) return { source: 'environment', envVar };
  const enabled = yield* isTelemetryEnabledBySetting(config);
  return enabled ? null : { source: 'setting' };
});

/**
 * A queued entry with the configuration of the workspace it was recorded in:
 * the flush runs outside any run, and must read that project's opt-out.
 */
interface QueuedUsageEntry {
  readonly entry: UsageLogEntry;
  readonly config: ConfigProvider;
  readonly env?: Readonly<Record<string, string | undefined>>;
}

/** A batch that failed to send, kept with its consent sources for the retry. */
interface RetryBatch {
  readonly batchId: string;
  readonly entries: readonly QueuedUsageEntry[];
}

/**
 * The batch could not be delivered or acknowledged and must be sent again.
 * The sender keeps it (`retryBatch`) before failing with this.
 */
class UsageBatchUndelivered extends Schema.TaggedError<UsageBatchUndelivered>()(
  'UsageBatchUndelivered',
  { reason: Schema.String },
) {}

/**
 * Deliver one batch. Succeeds with the acknowledgement, or with the
 * endpoint's permanent rejection (`retryable: false`) for the caller to
 * drop; everything else is {@link UsageBatchUndelivered} with the batch to
 * keep.
 */
const sendBatch = Effect.fn('UsageLogService.sendBatch')(function* (
  batch: RetryBatch,
  installId: string,
) {
  const undelivered = (reason: string) => new UsageBatchUndelivered({ reason });
  const client = yield* HttpClient.HttpClient;
  // The body read sits inside the same timed effect as the request, because
  // a server that stalls mid-body would otherwise hang the sender and the
  // close. `HttpClient.withScope` turns the interruption into an abort.
  // A non-2xx status is not a failure here: the endpoint answers a
  // rejection with a body the acknowledgement checks below read.
  const { status, data } = yield* Effect.gen(function* () {
    // The random install ID rides a header, lowercase UUIDv4, with no
    // Authorization: the endpoint keys anonymous usage on it.
    const request = yield* HttpClientRequest.post(USAGE_LOG_ENDPOINT, {
      headers: { 'X-TeXRA-Install-Id': installId },
    }).pipe(
      HttpClientRequest.bodyJson({
        batchId: batch.batchId,
        entries: batch.entries.map(({ entry }) => entry),
      }),
    );
    const response = yield* HttpClient.withScope(client).execute(request);
    const data = yield* response.json;
    return { status: response.status, data };
  }).pipe(
    Effect.scoped,
    Effect.mapError((error) => {
      if (!HttpClientError.isHttpClientError(error)) {
        // `bodyJson` fails with `HttpBodyError`, which has no message of
        // its own: `toErrorMessage` reads its tag then.
        return undelivered(toErrorMessage(error));
      }
      // The wrapper's message names the request that failed; only its
      // cause names the transport failure (a refused connection, a reset
      // socket). A billing warning is worth both.
      const { cause } = error.reason;
      return undelivered(
        cause === undefined
          ? error.message
          : `${error.message}: ${toErrorMessage(cause)}`,
      );
    }),
    Effect.timeoutOrElse({
      duration: REQUEST_TIMEOUT,
      orElse: () =>
        Effect.fail(
          undelivered(
            `Usage endpoint did not answer within ${Duration.format(REQUEST_TIMEOUT)}`,
          ),
        ),
    }),
  );
  const response = yield* Schema.decodeUnknownEffect(UsageLogResponseSchema)(
    data,
  ).pipe(Effect.mapError((error) => undelivered(error.message)));
  if (!response.success) {
    if (response.retryable === false) return response;
    return yield* undelivered(
      `Usage endpoint refused the batch: ${rejectionReason(response)}`,
    );
  }
  if (status < 200 || status >= 300) {
    return yield* undelivered(
      `Usage endpoint returned HTTP ${status} with a success acknowledgement`,
    );
  }
  if (response.accepted !== batch.entries.length) {
    return yield* undelivered(
      `Usage batch acknowledgement accepted ${response.accepted} of ${batch.entries.length} entries`,
    );
  }
  return response;
});

/**
 * The host's own telemetry switch, read live: the extension provides
 * `vscode.env.isTelemetryEnabled`, which overrides ours. Off, nothing is
 * sent and the first-run notice is not shown. Absent, on.
 */
export const HostTelemetrySwitch = Context.Reference<() => boolean>(
  '@texra/telemetry/HostTelemetrySwitch',
  { defaultValue: () => () => true },
);

/** What a host stamps on its entries. */
export interface UsageLogOptions {
  /** This host's version, reported with every entry. */
  readonly version: string | undefined;
  /** The editor this process runs in: the CLI, the desktop app, or the
   *  editor's own name on the extension host. */
  readonly editorType: string | undefined;
}

/**
 * One sender fiber sends the queued entries when a trigger asks (the
 * batch-size trigger and the periodic one), in order, one batch at a time,
 * retrying an undelivered one with backoff. The layer's close stops accepting
 * entries, stops the sender (cutting a backoff short, never a send), then
 * tries each batch still waiting once.
 */
export const usageLogLayer = (
  options: UsageLogOptions,
): Layer.Layer<UsageLog, never, HttpClient.HttpClient | AppState> =>
  Layer.effect(
    UsageLog,
    Effect.gen(function* () {
      const { version, editorType } = options;
      const hostTelemetryEnabled = yield* HostTelemetrySwitch;
      /** Entries waiting for the next batch; past capacity the oldest goes.
       *  The close ends it: no entry is accepted after, and those queued
       *  remain for the final drain. */
      const queue = yield* Queue.sliding<QueuedUsageEntry, Cause.Done>(
        MAX_QUEUE_SIZE,
      );
      /** A flush asked for; asking again while one waits is the same ask. */
      const triggers = yield* Queue.dropping<void>(1);
      let retryBatch: RetryBatch | null = null;
      let warnedUndelivered = false;

      /** The host's own switch (VS Code's telemetry setting) and the user's opt-outs, read live. */
      const allowed = (
        config: ConfigProvider,
        env: Readonly<Record<string, string | undefined>> | undefined,
      ): Effect.Effect<boolean> =>
        hostTelemetryEnabled()
          ? isTelemetryEnabledBySetting(config, env)
          : Effect.succeed(false);

      const requestFlush = Queue.offer(triggers, undefined);

      /** Finish the next batch: sent, dropped, or failed with it kept. */
      const sendNextBatch = Effect.fn('UsageLogService.sendNextBatch')(
        function* () {
          let batch = retryBatch;
          if (batch) {
            retryBatch = null;
          } else {
            const entries = yield* Queue.clear(queue);
            if (entries.length === 0) return;

            batch = { entries, batchId: crypto.randomUUID() };
          }

          // Each entry's consent again: a user who opted out after queueing
          // never has it shipped.
          const kept = yield* Effect.filter(batch.entries, ({ config, env }) =>
            allowed(config, env),
          );
          const dropped = batch.entries.length - kept.length;
          if (dropped > 0) {
            yield* Effect.logDebug(
              `Usage logging is disabled; dropped ${formatResultCount(dropped, 'entry')} without sending`,
            );
          }
          if (kept.length === 0) return;
          const pending = { ...batch, entries: kept };

          yield* Effect.logDebug(
            `Flushing ${pending.entries.length} entries (batch: ${pending.batchId})`,
          );

          // The install ID is created only here, after every opt-out has passed.
          const response = yield* readOrCreateInstallId().pipe(
            Effect.mapError(
              (error) =>
                new UsageBatchUndelivered({
                  reason: `install ID unavailable: ${toErrorMessage(error)}`,
                }),
            ),
            Effect.flatMap((installId) => sendBatch(pending, installId)),
            Effect.tapError(() =>
              Effect.sync(() => {
                retryBatch = pending;
              }),
            ),
          );
          // The endpoint answered: a run of delivery failures is over.
          warnedUndelivered = false;
          if (!response.success) {
            // The deployed endpoint and this build disagree. A retry cannot
            // change that and would hold back every entry behind it.
            yield* Effect.logWarning(
              `Usage endpoint rejected batch ${pending.batchId} for good (${rejectionReason(response)}); dropped ${pending.entries.length} entries`,
            ).pipe(
              Effect.annotateLogs({
                data: {
                  batchId: pending.batchId,
                  entryCount: pending.entries.length,
                  errorCode: response.errorCode,
                  error: response.error,
                },
              }),
            );
            return;
          }
          yield* Effect.logDebug(
            `Batch ${pending.batchId} sent successfully (${response.accepted} entries)`,
          );
        },
        withLogChannel(CHANNEL),
      );

      /** Send every batch that is due, one after another. An undelivered
       *  batch is kept for the retry and stops the drain. */
      const drain = Effect.fn('UsageLogService.drain')(function* () {
        while (retryBatch !== null || (yield* Queue.size(queue)) > 0) {
          // A batch taken from the queue is sent, discarded or kept before
          // the close can stop the sender: the request's own timeout still
          // ends a stalled send.
          yield* sendNextBatch().pipe(
            Effect.uninterruptible,
            Effect.tapError((error) =>
              Effect.suspend(() => {
                const requeued = retryBatch?.entries.length ?? 0;
                const requeuedMessage =
                  requeued > 0 ? `; requeued ${requeued} entries` : '';
                // Say so at warn when failures start, then at debug until
                // the endpoint answers again.
                const log = warnedUndelivered
                  ? Effect.logDebug
                  : Effect.logWarning;
                warnedUndelivered = true;
                return log(
                  `Failed to send usage batch${requeuedMessage}: ${error.reason}`,
                ).pipe(withLogChannel(CHANNEL));
              }),
            ),
          );
        }
      });

      // Randomized, so installs that failed together during an outage do
      // not all retry at the same instants.
      const backoff = cappedBackoff(
        randomizedExponentialBackoff(FLUSH_INTERVAL),
        MAX_RETRY_DELAY,
      );

      /** A flush nobody awaits. The retry schedule never ends, so only a
       *  defect reaches the end, reported here instead of ending the sender. */
      const backgroundFlush = Effect.fn('UsageLogService.backgroundFlush')(
        function* () {
          yield* drain().pipe(Effect.retry(backoff), Effect.orDie);
        },
        Effect.catchDefect((defect) =>
          Effect.logError(`Usage flush failed: ${toErrorMessage(defect)}`).pipe(
            withLogChannel(CHANNEL),
          ),
        ),
      );

      /** Queue one entry of the workspace `config` is of. */
      const log = Effect.fn('UsageLogService.log')(function* (
        { runId, ...record }: Parameters<UsageLog['Service']['log']>[0],
        config: ConfigProvider,
        env?: Readonly<Record<string, string | undefined>>,
      ) {
        if (!(yield* allowed(config, env))) return;

        // An entry the endpoint would reject would take its whole batch with
        // it: it is dropped here instead, naming the fields.
        const checked = decodeEntry(
          {
            ...record,
            ...(runId !== undefined && { streamId: runId }),
            timestamp: DateTime.formatIso(yield* DateTime.now),
            extensionVersion: version,
            editorType,
          },
          { errors: 'all' },
        );
        if (Result.isFailure(checked)) {
          yield* Effect.logWarning(
            `Dropped a usage entry the endpoint would reject: ${checked.failure.message}`,
          );
          return;
        }

        const full = yield* Queue.isFull(queue);
        const queued = yield* Queue.offer(queue, {
          entry: checked.success,
          config,
          ...(env !== undefined && { env }),
        });
        // Refused only once the close has ended the queue.
        if (!queued) return;
        if (full) yield* Effect.logWarning('Queue full, dropping oldest entry');
        const size = yield* Queue.size(queue);
        yield* Effect.logDebug(`Queued usage entry (queue size: ${size})`);

        if (size >= BATCH_SIZE) yield* requestFlush;
      }, withLogChannel(CHANNEL));

      const drainAndStop = Effect.fn('UsageLogService.drainAndStop')(function* (
        sender: Fiber.Fiber<never>,
      ) {
        yield* Queue.end(queue);

        // The sender stops at once unless a send is in flight, which it
        // finishes: past the deadline the wait is reported, not abandoned.
        const warning = yield* Effect.forkChild(
          Effect.sleep(DISPOSE_WARNING_TIMEOUT_MS).pipe(
            Effect.andThen(
              Effect.logWarning(
                'Dispose timeout waiting for in-flight flush',
              ).pipe(withLogChannel(CHANNEL)),
            ),
          ),
        );
        yield* Fiber.interrupt(sender);
        yield* Fiber.interrupt(warning);
        yield* drain().pipe(
          // Already logged by the drain; nothing is left to retry it.
          Effect.catchTag('UsageBatchUndelivered', () => Effect.void),
        );

        yield* Effect.logDebug('UsageLogService drained').pipe(
          withLogChannel(CHANNEL),
        );
      });

      const sender = yield* Effect.forkScoped(
        Effect.forever(
          Queue.take(triggers).pipe(Effect.andThen(backgroundFlush())),
        ),
      );
      // `Effect.schedule` waits one interval before the first request. The
      // close leaves this ticker to the scope: a request it makes then has
      // no sender.
      yield* Effect.forkScoped(
        Effect.schedule(requestFlush, Schedule.spaced(FLUSH_INTERVAL)),
        { startImmediately: true },
      );
      yield* Effect.addFinalizer(() => drainAndStop(sender));

      if (yield* telemetryOptOutEnvVar()) {
        yield* Effect.logInfo(
          `Usage logging is disabled by the environment (${TELEMETRY_OPT_OUT_ENV_VARS.join(' / ')})`,
        ).pipe(withLogChannel(CHANNEL));
      }

      yield* Effect.logDebug('UsageLogService started').pipe(
        withLogChannel(CHANNEL),
      );
      return { log };
    }).pipe(Effect.withSpan('UsageLogService.start')),
  );
