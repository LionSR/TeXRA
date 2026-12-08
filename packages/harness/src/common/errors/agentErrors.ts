import { Schema } from 'effect';
import type { SubscriptionFailure } from '@texra-ai/llm/node';

import {
  LaunchNoticeSchema,
  RouteFailureFieldsSchema,
  type SubscriptionSessionFailureSchema,
} from '@shared/schemas';

/**
 * A runtime failure of the agent layer: an installed plugin's agent that
 * cannot be read. A launch refused for its input is a {@link LaunchRefused}.
 *
 * Host-neutral, so any host can reference it.
 * A more specific error should be added only when a concrete thrower and
 * catcher exist for it — anything else duplicates the existing
 * `ModelFailure` verdict.
 */
export class AgentError extends Schema.TaggedError<AgentError>()('AgentError', {
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * A launch or resume refused before its run opens, for what its caller
 * asked: an unknown model (with the `notice` a host shows in place of the
 * message), a tool this build does not have, a configuration its schema
 * rejects, a conversation with no task, a run id already in use, a parent
 * that is gone or was stopped, or a resume with nothing to continue from.
 * Every host presents it as the caller's refusal, never as a crash.
 */
export class LaunchRefused extends Schema.TaggedError<LaunchRefused>()(
  'LaunchRefused',
  {
    message: Schema.String,
    notice: Schema.optional(LaunchNoticeSchema),
  },
) {}

/**
 * No route can carry a model call now: its credential is missing or cannot
 * be read, the subscription session needs a sign-in, or the model is unknown
 * or unavailable. A failure of the
 * harness's own model access, never a vendor's (that is llm's `ModelError`).
 * A missing key is the one fact a host acts on (it offers the key
 * setting); any other failure is read as its message, which for a
 * subscription session is the session's own failure, recorded with its
 * route and remedy (`session`) on the run's `route` failure.
 */
export class RouteUnavailable extends Schema.TaggedError<RouteUnavailable>()(
  'RouteUnavailable',
  {
    ...RouteFailureFieldsSchema.fields,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  /** `cause`, read as the reason no route can carry the call. */
  static of(cause: Error): RouteUnavailable {
    return new RouteUnavailable({ message: cause.message, cause });
  }

  /**
   * A subscription session that could not be read or renewed, as its facts:
   * the route that could not bill, the session's own failure, and whether
   * only a fresh sign-in helps (the sign-in error's `needsReauth`). The one
   * place either path that reads a session decides it.
   */
  static ofSession(
    route: (typeof SubscriptionSessionFailureSchema.Type)['route'],
    error: SubscriptionFailure,
  ): RouteUnavailable {
    return new RouteUnavailable({
      message: error.message,
      session: {
        route,
        needsReauth:
          error._tag === 'SubscriptionOAuthError' && error.needsReauth,
      },
      cause: error,
    });
  }
}
