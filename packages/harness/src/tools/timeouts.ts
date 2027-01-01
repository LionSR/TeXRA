/**
 * The transient-failure retry every network-boundary tool repeats ({@link
 * retryTransientFetch}) and the classification of a failed request into a
 * `ToolError` ({@link toFetchToolError}).
 */

import { Cause, Effect, Schedule, Scope, type Duration } from 'effect';
import { FetchHttpClient, HttpClient, HttpClientError } from 'effect/http';

import { serviceFetch } from '@platform/defaults/longRunningModelTransport';
import { ToolError } from '@shared/schemas';
import { randomizedExponentialBackoff } from '@utils/core/backoffSchedule';
import { toErrorMessage } from '@utils/errors/errorMessage';

/**
 * Whether an HTTP status is worth retrying: 408 request timeout, 429 rate
 * limit, or a 5xx server error. The llm package's retry of provider errors is
 * deliberately different: it also retries 409, which a provider API uses for a
 * session or resource race.
 */
export function isTransientHttpStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/**
 * A request that got no (complete) answer: nothing responded, or the
 * connection dropped mid-body (undici's `TypeError`, "terminated"; a
 * malformed body is a `SyntaxError`).
 */
function isTransportReason(
  reason: HttpClientError.HttpClientError['reason'],
): boolean {
  return (
    reason._tag === 'TransportError' ||
    (reason._tag === 'DecodeError' && reason.cause instanceof TypeError)
  );
}

/**
 * Whether a request's failure is transient. Only for idempotent requests (GET /
 * read-only RPC): retrying a write risks duplicate side effects.
 */
function isTransientRequestError(error: Error): boolean {
  if (Cause.isTimeoutError(error)) return true;
  if (!HttpClientError.isHttpClientError(error)) return false;
  const { reason } = error;
  return (
    isTransportReason(reason) ||
    (reason._tag === 'StatusCodeError' &&
      isTransientHttpStatus(reason.response.status))
  );
}

/**
 * The process client for one attempt of a {@link retryTransientFetch}: the
 * attempt's scope aborts its requests. Every tool request takes its client from
 * here or {@link scopedOkClient}.
 */
export const scopedClient = Effect.map(
  HttpClient.HttpClient,
  HttpClient.withScope,
);

/** The process client through the work's proxy policy (a project's `.env`
 *  proxy over the process's). */
export const serviceClient = Effect.gen(function* () {
  const fetchService = yield* serviceFetch('service', {});
  return HttpClient.transform(yield* HttpClient.HttpClient, (response) =>
    Effect.provideService(response, FetchHttpClient.Fetch, fetchService),
  );
});

/** {@link serviceClient} for one attempt, as {@link scopedClient}, where a
 *  non-2xx status fails with a `StatusCodeError`. */
export const scopedOkClient = Effect.map(serviceClient, (client) =>
  HttpClient.filterStatusOk(HttpClient.withScope(client)),
);

/** Retries after the first attempt of a {@link retryTransientFetch}. */
const TRANSIENT_FETCH_RETRIES = 2;

export interface RetryTransientFetchOptions<E> {
  /**
   * Base backoff before the first retry; doubles per retry, then scaled by
   * {@link randomizedExponentialBackoff}.
   */
  readonly minTimeout: number;
  /** Deadline for each attempt, connection and body read included. */
  readonly timeout: Duration.Input;
  /** Observes each transient failure, the last exhausted one included. */
  readonly onFailedAttempt?: (
    error: E | Cause.TimeoutError,
    retriesLeft: number,
  ) => Effect.Effect<void>;
}

/**
 * Run `request` under a per-attempt deadline that spans connection and body
 * read, retrying only transient failures (timeout, transport failure, 408/429,
 * 5xx). Any other failure ends the retry at once.
 */
export const retryTransientFetch = Effect.fn('timeouts.retryTransientFetch')(
  <T, E extends Error, R>(
    request: Effect.Effect<T, E, R | Scope.Scope>,
    options: RetryTransientFetchOptions<E>,
  ) =>
    Effect.scoped(request).pipe(
      Effect.timeout(options.timeout),
      Effect.tapError(
        Effect.fnUntraced(function* (error) {
          if (!options.onFailedAttempt || !isTransientRequestError(error)) {
            return;
          }
          const { attempt } = yield* Schedule.CurrentMetadata;
          yield* options.onFailedAttempt(
            error,
            TRANSIENT_FETCH_RETRIES - attempt,
          );
        }),
      ),
      Effect.retry({
        schedule: randomizedExponentialBackoff(options.minTimeout),
        times: TRANSIENT_FETCH_RETRIES,
        while: isTransientRequestError,
      }),
    ),
);

/** Tool-facing message for each failure class of a retried fetch. */
interface FetchToolErrorMessages {
  readonly timeout: string;
  readonly http: (status: number) => string;
  readonly network: (message: string) => string;
  readonly fallback: (message: string) => string;
}

/**
 * Classify the failure of a {@link retryTransientFetch} program into a {@link
 * ToolError}, by the same reasons the retry reads. A `ToolError` the request
 * itself failed with stays as it is.
 */
export function toFetchToolError(
  error: Error,
  messages: FetchToolErrorMessages,
): ToolError {
  if (error instanceof ToolError) return error;
  if (Cause.isTimeoutError(error)) return new ToolError(messages.timeout);
  if (HttpClientError.isHttpClientError(error)) {
    const { reason } = error;
    if (reason._tag === 'StatusCodeError') {
      return new ToolError(messages.http(reason.response.status));
    }
    if (isTransportReason(reason)) {
      return new ToolError(messages.network(toErrorMessage(error)));
    }
  }
  return new ToolError(messages.fallback(error.message));
}
