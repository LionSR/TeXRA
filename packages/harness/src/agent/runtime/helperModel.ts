/**
 * The helper model: one "helper model" setting behind session descriptions
 * and draft polishing, else (unset or unavailable) the asking run's own
 * model. Every use is one
 * non-streaming turn, text in, text out, on a binding `ModelAccess` makes for
 * the helper.
 *
 * A helper call is priced and reported to the usage log like every model
 * call; it writes no run history row, because it belongs to no run's history.
 */
import { Context, Effect, type Scope } from 'effect';

import { servableHelperModel } from '@agent/runtime/helperModelName';
import type { CallFailure } from '@common/errors/agentErrors';
import { ModelAccess } from '@agent/runtime/modelAccess/ModelAccess';
import { RouteUnavailable } from '@common/errors/agentErrors';
import type { Secrets } from '@platform/secrets';
import type { SubscriptionAccounts } from '@texra-ai/llm/node';
import type { AppState, ConfigProvider } from '@shared/config/settings';
import type { TokenUsageStats } from '@shared/schemas';
import { turnText } from '@shared/session/runFacts';
import type { UsageLog } from '@shared/usageLog';

import type { PlanQuotas } from '@model/planQuotas';
import { callModel } from './run/modelCall';
import type { UsageAttribution } from './run/pricing';
import type { HttpClient } from 'effect/http';

/** A single non-streaming helper-model text completion. */
export interface HelperPrompt {
  readonly userPrompt: string;
  readonly systemPrompt?: string;
}

/**
 * One helper call: bind the configured helper model (else `runModel`) for
 * this call alone and run one completion off the run's rows, priced and
 * reported to the usage log as `attribution`. No row is written. Returns the
 * turn's assistant text and its priced usage (`null`: the provider reported
 * none), for a caller whose row records what the call cost. The binding, the
 * retry limit and the usage consent read `config`, the asking session's,
 * beside the process's application state, `Secrets` and subscription
 * accounts.
 */
export const helperCall = Effect.fn('helperCall')(
  function* (
    config: ConfigProvider,
    { userPrompt, systemPrompt }: HelperPrompt,
    attribution: UsageAttribution,
    {
      retries,
      runModel,
    }: {
      /** Automatic retries; the configured batch when absent. */
      readonly retries?: number;
      /** The asking run's model, used when no helper model is configured;
       *  with neither, the call fails as unavailable. */
      readonly runModel?: string;
    } = {},
  ): Effect.fn.Return<
    { readonly text: string; readonly usage: TokenUsageStats | null },
    CallFailure,
    | Scope.Scope
    | HttpClient.HttpClient
    | UsageLog
    | AppState
    | Secrets
    | SubscriptionAccounts
    | PlanQuotas
  > {
    const access = yield* Effect.provide(
      ModelAccess,
      // The one binding is made now, in the caller's environment.
      ModelAccess.layer(config, Effect.succeed(Context.empty())),
    );
    const modelId = yield* Effect.mapError(
      servableHelperModel(config, runModel),
      RouteUnavailable.of,
    );
    if (modelId === undefined)
      return yield* new RouteUnavailable({
        message: 'No helper model is configured, and no run model to use.',
      });
    // One-shot deterministic text: the whole output budget, never sampled.
    // Its bind decides whether it can serve now, as a run's does.
    const bound = yield* access.bind({
      modelId,
      backend: undefined,
      textOnly: true,
      temperature: 0,
    });
    const { turn, usage } = yield* callModel({
      bound,
      ...(retries === undefined ? {} : { retries }),
      request: {
        mode: 'foreground',
        ...(systemPrompt === undefined ? {} : { system: systemPrompt }),
        messages: [
          { role: 'user', content: [{ kind: 'text', text: userPrompt }] },
        ],
      },
      settings: { config },
      attribution,
    });
    // The turn's assistant text, from the same leaf the run loop reads.
    return { text: turnText(turn), usage };
  },
  // The binding is this call's alone: released as soon as it answers.
  Effect.scoped,
);
