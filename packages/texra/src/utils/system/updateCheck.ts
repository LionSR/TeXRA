import { Clock, Effect, Result, Schema, SemVer } from 'effect';
import {
  HttpClient,
  HttpClientResponse,
  HttpIncomingMessage,
} from 'effect/http';

import { envFlag } from '@texra-ai/worldline/node';
import {
  withLogChannel,
  GlobalValues,
  type ValueFamily,
} from '@texra-ai/worldline/plugins';

import type { Cause } from 'effect';
import type { HttpClientError } from 'effect/http';
import type { DatabaseWriteFailed } from '@texra-ai/worldline';
import { NonNegativeIntSchema } from '@texra-ai/worldline/schemas';

/**
 * The published version a build at `current` is offered: the highest one
 * strictly newer by semver precedence (a plain release outranks any
 * prerelease of the same `x.y.z`, and `1.2.0-rc.10` beats `1.2.0-rc.2`). A
 * preview is offered only to a build that is itself one, so a stable build
 * stays on stable releases and a preview build moves to the next preview or
 * to the release that follows it. A version that does not parse is skipped,
 * so a malformed registry or release response never prompts an update.
 * Parsing is strict: the desktop strips a release tag's `desktop-v` first.
 * The result is the parsed version printed again, so it holds only the
 * letters, digits, `.`, `-` and `+` of the semver grammar.
 *
 * Shared by the CLI (`updateChecker.ts`) and desktop (`desktopUpdateChecker.ts`)
 * update checks.
 */
export function newestVersionFor(
  published: readonly string[],
  current: string,
): string | undefined {
  const running = SemVer.parse(current.trim());
  if (Result.isFailure(running)) return undefined;
  const preview = SemVer.isPrerelease(running.success);
  let newest = running.success;
  for (const version of published) {
    const parsed = SemVer.parse(version.trim());
    if (
      Result.isSuccess(parsed) &&
      (preview || !SemVer.isPrerelease(parsed.success)) &&
      SemVer.isGreaterThan(parsed.success, newest)
    )
      newest = parsed.success;
  }
  return newest === running.success ? undefined : SemVer.format(newest);
}

/** An explicit process opt-out applies to both hosts, even if a project's
 *  .env says otherwise. */
export const updateChecksDisabled = () =>
  envFlag('TEXRA_NO_UPDATE_CHECK', process.env);

// CLI invocations share a daily check. The running desktop owns its own timer.
const DAILY_UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const UPDATE_CHECKS: ValueFamily<{ readonly lastCheckedAt: number }> =
  Object.freeze({
    name: 'update-check',
    schema: Schema.Struct({ lastCheckedAt: NonNegativeIntSchema }),
  });

/** Result of consulting an update source. */
export interface UpdateCheckFetchResult {
  /** Every version the source publishes (each npm dist-tag, each recent
   *  release), when it answered. */
  versions: readonly string[] | undefined;
  /** Whether the result came from a successful live refresh. */
  refreshed: boolean;
}

/** What a daily check found: the host announces it, then records the
 *  check, each as it decides. */
interface UpdateCheckFinding {
  /** The published release this build is offered, when one is newer. */
  readonly latest: string | undefined;
  /** Stamp the check as done now; nothing when the source did not refresh. */
  readonly recordChecked: Effect.Effect<void, DatabaseWriteFailed>;
}

interface DailyUpdateCheckOptions<R> {
  currentVersion: string;
  fetchLatest: Effect.Effect<UpdateCheckFetchResult, Error, R>;
}

/** Consult the source, unless the user opted out (`TEXRA_NO_UPDATE_CHECK`)
 *  or the CLI checked within the day; undefined when either holds, or the
 *  source named no release. */
export const runDailyUpdateCheck = Effect.fn('updateCheck.runDailyUpdateCheck')(
  function* <R>({
    currentVersion,
    fetchLatest,
  }: DailyUpdateCheckOptions<R>): Effect.fn.Return<
    UpdateCheckFinding | undefined,
    Error,
    R | GlobalValues
  > {
    if (yield* updateChecksDisabled()) return undefined;
    const values = yield* GlobalValues;
    const previous = yield* values.get(UPDATE_CHECKS, 'cli');
    const nowMs = yield* Clock.currentTimeMillis;
    if (
      previous?.lastCheckedAt != null &&
      nowMs - previous.lastCheckedAt < DAILY_UPDATE_CHECK_INTERVAL_MS
    )
      return undefined;

    const { versions, refreshed } = yield* fetchLatest;
    if (versions === undefined) return undefined;
    return {
      latest: newestVersionFor(versions, currentVersion),
      recordChecked: refreshed
        ? values.modify(UPDATE_CHECKS, ['cli'], () =>
            Result.succeed([
              undefined,
              { cli: { lastCheckedAt: nowMs } },
            ] as const),
          )
        : Effect.void,
    };
  },
);

interface FetchUpdateSourceOptions<A> {
  url: string;
  /** The response body. */
  schema: Schema.Codec<A, unknown>;
  timeoutMs: number;
  headers: Readonly<Record<string, string>>;
}

/**
 * Fetch an update source's JSON body. Update checks are best-effort:
 * non-success responses, malformed payloads, timeouts, and network failures
 * all yield `undefined`, logged at debug (a warning would print on every
 * offline CLI start).
 */
export const fetchUpdateSource = <A>({
  url,
  schema,
  timeoutMs,
  headers,
}: FetchUpdateSourceOptions<A>): Effect.Effect<
  A | undefined,
  never,
  HttpClient.HttpClient
> =>
  HttpClient.get(url, { headers }).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpIncomingMessage.schemaBodyJson(schema)),
    Effect.timeout(timeoutMs),
    Effect.catch(
      (
        error:
          | HttpClientError.HttpClientError
          | Schema.SchemaError
          | Cause.TimeoutError,
      ) =>
        Effect.logDebug(`Update check of ${url} failed: ${error.message}`).pipe(
          withLogChannel('updateCheck'),
          Effect.as(undefined),
        ),
    ),
  );
