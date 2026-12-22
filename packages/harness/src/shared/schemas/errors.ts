import { getReasonPhrase } from 'http-status-codes';
import { Result, Schema, Struct } from 'effect';
import {
  ModelErrorFieldsSchema,
  PLAN_ROUTES,
  type PlanRoute,
  PlanRouteSchema,
  providerDisplayName,
} from '@texra-ai/llm';

import { SUBSCRIPTION_ROUTES } from '@shared/model/subscriptionAuth';
import { formatLocalTime } from '@utils/text/stringUtils';

/** A route that bills a signed-in subscription session (ChatGPT, Grok). */
const SubscriptionSessionRouteSchema = PlanRouteSchema.pick(
  Object.values(SUBSCRIPTION_ROUTES),
);

/** A signed-in subscription that could not bill a call: its route, and
 *  whether only a fresh sign-in can help (else it may recover). */
export const SubscriptionSessionFailureSchema = Schema.Struct({
  route: SubscriptionSessionRouteSchema,
  needsReauth: Schema.Boolean,
});

/** Model access finding no route to send a call on: the facts a run's
 *  `route` failure records and `RouteUnavailable` raises. */
export const RouteFailureFieldsSchema = Schema.Struct({
  message: Schema.String,
  /** The route's credential is not set anywhere the run reads. */
  missingApiKey: Schema.optional(Schema.Literal(true)),
  /** A signed-in subscription that could not bill the call. */
  session: Schema.optional(SubscriptionSessionFailureSchema),
});

/**
 * A model call's failure as a run records it: the verdict, never its words.
 * `model` is llm's verdict on the vendor's reply (its kind, the vendor's own
 * message and status, and the quota a used-up plan or credit names), and
 * `route` is model access finding no route to send on (a missing key, a
 * subscription session that could not bill). `provider` is the binding's.
 * Each reader words it ({@link modelFailureMessage}, or an app's own copy),
 * so a wording change is not a format change.
 */
export const ModelFailureSchema = Schema.Union([
  ModelErrorFieldsSchema.mapFields(
    Struct.pick(['kind', 'message', 'status', 'requestId', 'quota']),
  ).mapFields(
    Struct.assign({
      source: Schema.Literal('model'),
      provider: Schema.optional(Schema.String),
    }),
  ),
  Schema.Struct({
    source: Schema.Literal('route'),
    provider: Schema.optional(Schema.String),
    ...RouteFailureFieldsSchema.fields,
  }),
]);
/** {@link ModelFailureSchema}'s value. */
export type ModelFailure = typeof ModelFailureSchema.Type;

/** The plan a failure says ran out, and when it resets, in epoch
 *  milliseconds; none for the account's own credit or any other failure. */
export function usedUpPlanOf(
  failure: ModelFailure,
): { readonly plan: PlanRoute; readonly resetAt?: number } | undefined {
  if (failure.source !== 'model') return undefined;
  const { quota } = failure;
  if (quota === undefined || quota.plan === null) return undefined;
  return { ...quota, plan: quota.plan };
}

/** An HTTP status's reason phrase; undefined for an unknown code (`getReasonPhrase` throws). */
export function reasonPhrase(statusCode: number): string | undefined {
  return Result.getOrUndefined(Result.try(() => getReasonPhrase(statusCode)));
}

/**
 * The provider a plan bills, by its own name (`OpenAI` for a ChatGPT plan):
 * how the plain words below name a plan, so an embedder without copy of its
 * own reads what ran out. An app's switch and sign-in labels are its copy,
 * worded from the same facts where it shows them.
 */
const planOwner = (plan: PlanRoute): string =>
  providerDisplayName(PLAN_ROUTES[plan].provider);

/**
 * A model call's failure in plain words, the one wording of the verdict for
 * every reader without copy of its own: a used-up plan says what ran out
 * and what to do; an overflowed window says why a retry cannot help; a
 * subscription session says its remedy; anything else is the vendor's
 * message under its status.
 */
export function modelFailureMessage(failure: ModelFailure): string {
  if (failure.source === 'route') {
    const { message, session } = failure;
    if (session === undefined) return message;
    const remedy = session.needsReauth
      ? 'Sign in again'
      : 'Try again in a moment';
    return `Your ${planOwner(session.route)} subscription is unavailable: ${message} ${remedy}, or turn the subscription off.`;
  }
  const used = usedUpPlanOf(failure);
  if (used !== undefined) {
    const reset =
      used.resetAt === undefined
        ? ''
        : ` It resets at ${formatLocalTime(used.resetAt)}.`;
    return `${planOwner(used.plan)} subscription usage limit reached.${reset} Switch to your own API key to keep working, or wait until the limit resets.`;
  }
  if (failure.kind === 'context-overflow')
    return (
      `${failure.message} Retrying would resend the same oversized request. ` +
      'Start a new task, or reduce attached files and tool output.'
    );
  const { status } = failure;
  const statusText = status === undefined ? undefined : reasonPhrase(status);
  const message = failure.message || statusText || 'Provider request failed';
  return status
    ? `HTTP ${status}${statusText ? ` ${statusText}` : ''} – ${message}`
    : message;
}

/**
 * An error log row's data beside its text: a model call's failure as its
 * verdict, the `operation` a failure happened in, and what more there is to
 * say of it (`message`). `decodeLogPayload` reads it
 * with `onExcessProperty: 'error'`: an imported trace's row with a field
 * this build lacks must fail loudly rather than lose it silently.
 */
export const ErrorLogDataSchema = Schema.Struct({
  failure: Schema.optional(ModelFailureSchema),
  message: Schema.optional(Schema.String),
  operation: Schema.optional(Schema.String),
});
export type ErrorLogData = typeof ErrorLogDataSchema.Type;
