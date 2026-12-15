import { Context, Effect, Layer, Schema } from 'effect';

import { BillingRouteSchema, TurnProtocolSchema } from '@texra-ai/llm';
import type { ConfigProvider } from '@shared/config/settings';
import {
  NonNegativeFiniteSchema,
  NonNegativeIntSchema,
  RunIdSchema,
} from '@shared/schemas';

const Count = NonNegativeIntSchema;

/**
 * One model call's usage as the harness reports it to the process's
 * {@link UsageLog}: the catalog entry and its protocol, the call's counts
 * and list cost, and who it served. What a sender adds to it and ships is
 * the sender's own.
 */
export const UsageRecordSchema = Schema.Struct({
  /** The catalog id, before any route's rewrite. */
  model: Schema.NonEmptyString,
  /** Wire surface of the turn (`openai-responses`, `anthropic-messages`,
   *  ...). */
  provider: TurnProtocolSchema,
  /** The listed program the call served (`usageAgentName`); absent for a
   *  chat run and a call outside any run's program. */
  agentName: Schema.optional(Schema.NonEmptyString),
  /** The route the call was billed through. */
  usageRoute: Schema.optional(BillingRouteSchema),
  /** The run the call served; absent for a call that serves no run. */
  runId: Schema.optional(RunIdSchema),
  /** Cache-miss input tokens; the cache reads are `cachedInputTokens`. */
  inputTokens: Count,
  outputTokens: Count,
  /** What the call costs at the catalog's list prices, in USD, whatever
   *  the route billed: a plan's call is covered by its subscription. A
   *  model the catalog lists only for a plan (Kimi Code's
   *  `kimi-for-coding*`) has no list price, so its calls report 0. */
  listCost: NonNegativeFiniteSchema,
  responseTimeMs: Schema.optional(Count),
  cachedInputTokens: Schema.optional(Count),
  reasoningTokens: Schema.optional(Count),
});

/** One model call's usage as the harness reports it ({@link UsageRecordSchema}). */
export type UsageRecord = typeof UsageRecordSchema.Type;

/** The process-owned producer; the app supplies its scoped sender
 *  implementation. */
export class UsageLog extends Context.Service<
  UsageLog,
  {
    readonly log: (
      record: UsageRecord,
      config: ConfigProvider,
      /** The environment the recording run saw (its project's `.env`
       *  over the process's), whose opt-out variables also gate it;
       *  absent, the process's own. */
      env?: Readonly<Record<string, string | undefined>>,
    ) => Effect.Effect<void>;
  }
>()('@texra-ai/worldline/UsageLog') {
  static readonly disabled = Layer.succeed(UsageLog)({
    log: () => Effect.void,
  });
}
