import { Predicate } from 'effect';
import { ModelError } from '@texra-ai/llm';

import type { ModelFailure, RunEndError } from '@shared/schemas';
import { causeChain, toErrorMessage } from '@utils/errors/errorMessage';

import { type CallFailure, RouteUnavailable } from './agentErrors';

/**
 * A model call's failure as a run records it: llm's verdict on the vendor's
 * reply, or the route that could not carry the call, on a binding of
 * `provider` when the caller knows it. A subscription session that failed
 * inside a request (its token could not be read or renewed) comes back
 * through llm as an `authentication` failure caused by the route's own,
 * which says what to do.
 */
export function modelFailureOf(
  error: CallFailure,
  provider?: string,
): ModelFailure {
  const on = provider === undefined ? {} : { provider };
  const failed =
    error instanceof ModelError && error.cause instanceof RouteUnavailable
      ? error.cause
      : error;
  if (failed instanceof RouteUnavailable)
    return {
      source: 'route',
      ...on,
      message: failed.message,
      ...(failed.missingApiKey && { missingApiKey: true }),
      ...(failed.session && { session: failed.session }),
    };
  const { kind, message, status, requestId, quota } = failed;
  return {
    source: 'model',
    ...on,
    kind,
    message,
    ...(status !== undefined && { status }),
    ...(requestId !== undefined && { requestId }),
    ...(quota !== undefined && { quota }),
  };
}

/** The model call's failure `err` is or was caused by. */
export const callFailureIn = (err: unknown): CallFailure | undefined =>
  causeChain(err).find(
    (cause) => cause instanceof ModelError || cause instanceof RouteUnavailable,
  );

/** SQLite's primary result code for a full disk (`SQLITE_FULL`). */
const SQLITE_FULL = 13;

/** Whether an error is a full disk: an `ENOSPC` errno, or SQLite reporting
 *  `SQLITE_FULL` (`node:sqlite` puts the extended result code on `errcode`;
 *  the low byte is the primary one). */
const isDiskFullError = (err: unknown): boolean =>
  causeChain(err).some(
    (current) =>
      (Predicate.hasProperty(current, 'code') && current.code === 'ENOSPC') ||
      (Predicate.hasProperty(current, 'errcode') &&
        Predicate.isNumber(current.errcode) &&
        (current.errcode & 0xff) === SQLITE_FULL),
  );

/** The words of a full disk, wherever one is met. */
const DISK_FULL_MESSAGE =
  'No space left on device. Free up disk space and try again.';

/** What a failure is, decided once for every reader, and what a run's
 *  `run.end` records: a full disk (an errno), the model failure in the
 *  cause chain, or anything else in its own words. */
export function classifyAgentError(err: unknown): RunEndError {
  if (isDiskFullError(err))
    return { kind: 'disk-full', message: DISK_FULL_MESSAGE };
  const failed = callFailureIn(err);
  return failed === undefined
    ? { kind: 'unexpected', message: toErrorMessage(err) }
    : { kind: 'model', failure: modelFailureOf(failed) };
}
