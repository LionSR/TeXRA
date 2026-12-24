/**
 * Reading a failed request's reply: the SDK's body, the adapter's HTTP
 * status or a streamed error's type, and the message that is safe to show.
 * The verdict (`verdict.ts`) is decided over this reading.
 */
// Third-party imports
import { Option, Predicate, Schema } from 'effect';

// Local imports
import { sortedJson } from './continuation.js';
import type { ModelError } from '../errors.js';

/** A loosely typed object off an SDK error or a reply body. */
type Fields = Record<string, unknown>;

/** What one failure's reply says, read once. */
export interface Reply {
  readonly status: number | undefined;
  /** What the vendor names the failure by: the `type`, `code` and
   *  `details.error_code` of the body's `error` envelope, then the body's. */
  readonly codes: readonly string[];
  /** All the failure says, where a vendor's own phrases are looked for. */
  readonly text: string;
  /**
   * The text to show: the vendor's own sentence, which an SDK wraps in the
   * status and request facts kept beside it here; else the SDK's message,
   * unless it is only the serialized body (which may hold the request);
   * empty when nothing else explains it.
   */
  readonly message: string;
  /** How long until a used-up quota resets, when the body counts it. */
  readonly resetsInSeconds: number | undefined;
}

/** A non-blank string field. */
const stringField = (value: Fields, key: string): string | undefined => {
  const field = value[key];
  return typeof field === 'string' && field.trim() !== '' ? field : undefined;
};

/** A finite number field. */
const numberField = (value: Fields, key: string): number | undefined => {
  const field = value[key];
  return typeof field === 'number' && Number.isFinite(field)
    ? field
    : undefined;
};

/** The body and its `{ error }` envelope, as objects: SDKs keep one or the other. */
const envelopes = (body: unknown): Fields[] =>
  Predicate.isObject(body) ? [body, body.error].filter(Predicate.isObject) : [];

/** The first non-blank string `key` across the body and its envelope. */
export const firstString = (body: unknown, key: string): string | undefined =>
  envelopes(body)
    .map((candidate) => stringField(candidate, key))
    .find(Predicate.isNotUndefined);

/** The first finite number `key` across the body and its envelope. */
export const firstNumber = (body: unknown, key: string): number | undefined =>
  envelopes(body)
    .map((candidate) => numberField(candidate, key))
    .find(Predicate.isNotUndefined);

const decodeJsonText = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Unknown),
);

/** JSON text, or `undefined` when it is not JSON. */
const parsedJson = (text: string): unknown =>
  Option.getOrUndefined(decodeJsonText(text));

/** The status a provider's error type or code stands for, when the reply lost
 *  its status: the one table that says which codes a repeat can clear. */
const STATUS_BY_ERROR_CODE: ReadonlyMap<string, number> = new Map([
  // Anthropic and OpenAI
  ['invalid_request_error', 400],
  ['authentication_error', 401],
  ['billing_error', 402],
  ['permission_error', 403],
  ['not_found_error', 404],
  ['conflict_error', 409],
  ['request_too_large', 413],
  ['rate_limit_error', 429],
  ['rate_limit_exceeded', 429],
  ['slow_down', 429],
  ['api_error', 500],
  ['server_error', 500],
  ['server_is_overloaded', 503],
  ['service_unavailable_error', 503],
  ['timeout_error', 504],
  ['vector_store_timeout', 504],
  ['overloaded_error', 529],
  // Google's Interactions API
  ['failed_precondition', 400],
  ['invalid_request', 400],
  ['parameter_unknown', 400],
  ['authentication', 401],
  ['payment_required', 402],
  ['permission_denied', 403],
  ['model_not_found', 404],
  ['not_found', 404],
  ['aborted', 409],
  ['quota_exceeded', 429],
  ['too_many_requests', 429],
  ['service_unavailable', 503],
  ['deadline_exceeded', 504],
]);

export const statusOfErrorCode = (code: string): number | undefined =>
  STATUS_BY_ERROR_CODE.get(code);

/** The body's codes ({@link Reply.codes}). Anthropic's envelope types itself
 *  `error`, so the nested error's are read first. */
const codesOf = (body: unknown): string[] =>
  envelopes(body)
    .toReversed()
    .flatMap((fields) => [
      stringField(fields, 'type'),
      stringField(fields, 'code'),
      Predicate.isObject(fields.details)
        ? stringField(fields.details, 'error_code')
        : undefined,
    ])
    .filter(Predicate.isNotUndefined);

/** The vendor's own sentence: a `message`, or an `error` that is one, as
 *  xAI's is. */
const sentenceOf = (body: unknown): string | undefined =>
  typeof body === 'string'
    ? body
    : (firstString(body, 'message') ?? firstString(body, 'error'));

/** Whether `text` is the body serialized, whole or as its embedded JSON. */
function serializes(text: string, body: unknown): boolean {
  if (typeof body === 'string')
    return text === body || text.includes(JSON.stringify(body));
  if (!Predicate.isObjectOrArray(body)) return false;
  try {
    const serialized = JSON.stringify(body);
    if (serialized.length > 2 && text.includes(serialized)) return true;
    const [open, close] = Array.isArray(body) ? ['[', ']'] : ['{', '}'];
    const start = text.indexOf(open);
    const end = text.lastIndexOf(close);
    return (
      start >= 0 &&
      end > start &&
      // Compare JSON values on both sides, including an SDK object's toJSON.
      sortedJson(parsedJson(text.slice(start, end + 1))) === sortedJson(body)
    );
  } catch {
    // A cyclic body is not one an SDK serialized into its message.
    return false;
  }
}

/** One failure's reply, read once. */
export function readReply(error: ModelError): Reply {
  /** The SDK error, or the failure itself when the adapter kept none. */
  const source: Error & { readonly error?: unknown; readonly body?: unknown } =
    error.cause instanceof Error ? error.cause : error;
  // The SDKs expose decoded bodies as `error`. Google's also keeps the raw
  // text, which is read first: its decoded object drops the reply of Google's
  // gateway, a list of one error. Terminal events are plain objects.
  const raw =
    typeof source.body === 'string' ? parsedJson(source.body) : undefined;
  const decoded =
    (Array.isArray(raw) ? raw[0] : raw) ??
    source.error ??
    (Predicate.isObjectOrArray(error.cause) && source === error
      ? error.cause
      : undefined);
  const said = sentenceOf(decoded);
  const codes = codesOf(decoded);
  // The adapter owns HTTP status. SSE errors may carry only a body code;
  // that code also outranks a non-error HTTP status such as the stream's 200.
  const status =
    error.status !== undefined && error.status >= 400
      ? error.status
      : (codes.map(statusOfErrorCode).find(Predicate.isNotUndefined) ??
        error.status);
  const own = (source.message || error.message).trim();
  return {
    codes,
    status,
    text: [error.message, own, said].join('\n'),
    // Empty when the only text there is would show the serialized body.
    message:
      said ??
      (serializes(own, source.error ?? decoded ?? source.body) ? '' : own),
    resetsInSeconds: firstNumber(decoded, 'resets_in_seconds'),
  };
}
