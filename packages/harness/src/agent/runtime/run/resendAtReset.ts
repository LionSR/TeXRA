/**
 * A failed turn that is sent again without its person. When the plan that
 * paid for the turn ran out and says when it resets, the run waits for that
 * time, or for the same account's quota to be back sooner, and sends the turn
 * again: the same plan pays, so nothing is decided for the person. The time and what it holds for are on the turn's `waiting` row,
 * so a run resumed meanwhile still sends it.
 */
import { Clock, Effect, ScopedRef } from 'effect';

import { sleepUntil } from '@agent/followUp/FollowUpReader';
import { ModelAccess } from '@agent/runtime/modelAccess/ModelAccess';
import { SessionRoots } from '@platform/workspaceRoots';
import { Settings } from '@shared/config/settings';
import {
  type FailedTurn,
  type ModelFailure,
  usedUpPlanOf,
} from '@shared/schemas';
import { MODEL_RETRY_AT_RESET_SETTING } from '@shared/state/stateSettings';
import { sha256 } from '@utils/core/idHash';

import { AgentRun } from './AgentRun';

/** How long after a plan's stated reset its turn is sent again: a clock a
 *  little ahead of the provider's would only be told to wait once more. */
const RESET_MARGIN_MS = 60_000;

/** Whether the person lets a turn be sent again, as the setting stands now. */
const allowed = Effect.map(SessionRoots, ({ config }) =>
  Settings.get(config, MODEL_RETRY_AT_RESET_SETTING),
);

/** What the run's calls are sent on now ({@link FailedTurn.resendOn}). */
const sentOn = Effect.flatMap(AgentRun, ({ model }) =>
  Effect.map(ScopedRef.get(model), ({ modelId, route, account }) =>
    sha256([modelId, route.plan, account ?? null]),
  ),
);

/** The turn that ended on `failure` as its `waiting` row records it, with
 *  the time it is sent again when it is. A run that ends with its cycle does
 *  not wait. A reset already past is no time to wait for, and would send the
 *  turn every minute. */
export const failedTurn = Effect.fn('resendAtReset.failedTurn')(function* (
  failure: ModelFailure,
): Effect.fn.Return<FailedTurn, never, AgentRun | SessionRoots> {
  const resetAt = usedUpPlanOf(failure)?.resetAt;
  if (
    resetAt === undefined ||
    resetAt <= (yield* Clock.currentTimeMillis) ||
    (yield* AgentRun).stopAfterCycle ||
    !(yield* allowed)
  )
    return { failure };
  return {
    failure,
    resendAt: resetAt + RESET_MARGIN_MS,
    resendOn: yield* sentOn,
  };
});

/** Ends when the turn is to be sent again: at `resendAt`, or once the quota
 *  of the plan and account the run is bound to is back before that. */
export const resendDue = Effect.fn('resendAtReset.due')(function* (
  resendAt: number,
) {
  const { model } = yield* AgentRun;
  const { route, account } = yield* ScopedRef.get(model);
  const access = yield* ModelAccess;
  yield* Effect.raceFirst(
    sleepUntil(resendAt),
    route.plan === null
      ? Effect.never
      : access.planRestored(route.plan, account),
  );
});

/** Whether the time on `failed` still holds. On another model or account
 *  since, or with the setting turned off, only the person sends it again. */
export const resendStands = Effect.fn('resendAtReset.stands')(function* ({
  resendOn,
}: FailedTurn) {
  return resendOn === (yield* sentOn) && (yield* allowed);
});
