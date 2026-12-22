/**
 * One completed model call off a run's rows: a compaction summary or a
 * follow-up suggestion on its run's binding, or a helper call (a session
 * description, a draft polish) on a binding of its own. No row records the
 * call, so no resume continues it: one cut short is made anew. Like a turn
 * each attempt's usage goes to the usage log, and it is resent while llm says
 * the same request can succeed, up to the binding's automatic retries. A
 * subscription token the provider rejects is llm's to renew, inside the
 * request.
 */
import { Duration, Effect, Result } from 'effect';
import {
  completedTurn,
  type ModelError,
  type TurnRequest,
  type TurnResult,
} from '@texra-ai/llm';

import type { BoundModel } from '@agent/runtime/modelAccess/ModelAccess';
import { resending } from '@agent/runtime/resend';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import type { TokenUsageStats } from '@shared/schemas';
import { UsageLog } from '@shared/usageLog';

import { priceTurnUsage, reportUsage, type UsageAttribution } from './pricing';

/** A completed call and its priced usage (`null`: none reported). */
export interface ModelCallResult {
  readonly turn: TurnResult;
  readonly usage: TokenUsageStats | null;
}

interface ModelCall {
  /** The binding the call is made on. */
  readonly bound: BoundModel;
  /** A foreground request; each attempt prepares it on its binding. */
  readonly request: TurnRequest;
  /** The session's configuration: usage consent reads it. */
  readonly settings: Pick<WorkspaceRoots, 'config'>;
  readonly attribution: UsageAttribution;
  /** Automatic retries; the binding's when absent. */
  readonly retries?: number;
}

/**
 * One completed call off a run's rows: prepared in the foreground, streamed
 * to its completed result, reported and priced.
 */
export const callModel = Effect.fn('ModelInvoker.call')(function* (
  call: ModelCall,
): Effect.fn.Return<ModelCallResult, ModelError, UsageLog> {
  const usageLog = yield* UsageLog;
  const { bound } = call;
  const attempt = Effect.fn('modelCall.attempt')(function* () {
    const prepared = yield* bound.model.prepareTurn(call.request);
    if (prepared.mode !== 'foreground')
      return yield* Effect.die(
        new Error('A call off a run prepared as background work.'),
      );
    // Timed on the monotonic clock, which a wall-clock step cannot reverse.
    const [elapsed, answer] = yield* Effect.timed(
      Effect.result(completedTurn(bound.model.streamTurn(prepared))),
    );
    // An attempt that failed can have been billed too.
    yield* reportUsage(
      usageLog,
      bound,
      (Result.isSuccess(answer) ? answer.success : answer.failure).usage ??
        null,
      Duration.toMillis(elapsed),
      call.attribution,
      call.settings,
    );
    const turn = yield* Effect.fromResult(answer);
    return { turn, usage: priceTurnUsage(bound, turn.usage) };
  });
  return yield* resending(attempt(), call.retries ?? bound.automaticRetries);
});
