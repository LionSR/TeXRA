import { getReasonPhrase } from 'http-status-codes';
import { Record, Result, Schema, Struct } from 'effect';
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
 * Each reader words it ({@link modelFailureWords}), so a wording change is
 * not a format change.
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

/** What an app names differently in the words of a failure. */
export interface FailureNames {
  readonly plans: Readonly<
    Record<
      PlanRoute,
      {
        /** The plan, and the switch that turns it off. */
        readonly plan: string;
        /** What its models can bill through once the plan is off. */
        readonly fallback: string;
        /** Signing in to it, for a plan someone signs in to. */
        readonly signIn?: string;
      }
    >
  >;
  /** A time, in epoch milliseconds. */
  readonly time: (at: number) => string;
}

/** The names an app without copy of its own reads: a plan is its provider's
 *  (an OpenAI subscription, for a ChatGPT plan). */
const PLAIN_NAMES: FailureNames = Object.freeze({
  plans: Object.freeze(
    Record.map(PLAN_ROUTES, ({ provider }) => ({
      plan: `${providerDisplayName(provider)} subscription`,
      fallback: 'your own API key',
    })),
  ),
  time: formatLocalTime,
});

/**
 * Why a model call failed and what can be done about it, from the verdict the
 * run recorded: the one wording, for a parent agent, an embedder and every
 * host. One case per class of failure someone acts on differently: a
 * subscription that could not bill, a used-up plan or credit, a rejected
 * credential, a conversation too long for the model, a provider that is busy
 * or down, and the network. What the provider said itself is quoted only
 * where the verdict says no more.
 */
export function modelFailureWords(
  failure: ModelFailure,
  { plans, time }: FailureNames = PLAIN_NAMES,
): { readonly reason: string; readonly remedy?: string } {
  const message = failure.message.trim().replace(/\.$/, '');
  const said = message === '' ? '.' : `: ${message}.`;
  if (failure.source === 'route') {
    if (failure.session === undefined) return { reason: failure.message };
    const { plan, signIn = 'Sign in' } = plans[failure.session.route];
    const remedy = failure.session.needsReauth
      ? `${signIn} again`
      : 'Try again in a moment';
    return {
      reason: `${plan} unavailable${said}`,
      remedy: `${remedy}, or turn off "${plan}".`,
    };
  }
  const { kind, quota, status } = failure;
  const used = usedUpPlanOf(failure);
  if (used !== undefined) {
    const { plan, fallback } = plans[used.plan];
    const reset =
      used.resetAt === undefined ? '' : ` Resets ${time(used.resetAt)}.`;
    return {
      reason: `${plan} usage limit reached.${reset}`,
      remedy: `Switch to ${fallback} to keep working, or wait until the limit resets.`,
    };
  }
  const named =
    failure.provider === undefined
      ? undefined
      : providerDisplayName(failure.provider);
  const provider = named ?? 'The provider';
  if (quota !== undefined)
    return {
      reason: `${provider} says this account is out of credit or over its spending limit.`,
      remedy: 'Add credit with the provider, or switch to another model.',
    };
  const code = status === undefined ? '' : ` (${status})`;
  if (kind === 'authentication')
    return {
      reason: `${provider} rejected the credentials${code}.`,
      remedy: 'Check the API key or sign in again.',
    };
  if (kind === 'context-overflow')
    return {
      reason: 'This conversation is too long for the model.',
      remedy:
        'Trying again sends the same request. Switch to a model with a larger context window, or start a new task.',
    };
  if (kind === 'transport')
    return {
      reason: `Could not reach ${named ?? 'the provider'}${said}`,
      remedy: 'Check your connection, then try again.',
    };
  if (status === 429 && kind !== 'invalid-request')
    return {
      reason: `${provider} is limiting requests${code}${said}`,
      remedy: 'Wait a moment, then try again.',
    };
  if (status !== undefined && status >= 500)
    return {
      reason: `${provider} could not answer${code}${said}`,
      remedy: 'This is usually temporary. Try again in a moment.',
    };
  return { reason: `${provider} rejected the request${code}${said}` };
}

/** {@link modelFailureWords} as one text. */
export function modelFailureText(
  failure: ModelFailure,
  names?: FailureNames,
): string {
  const { reason, remedy } = modelFailureWords(failure, names);
  return remedy === undefined ? reason : `${reason} ${remedy}`;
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
