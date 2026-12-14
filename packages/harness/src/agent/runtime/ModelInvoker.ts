/**
 * The one service that touches the llm `Model` for a run: `invoke`, a turn
 * on the run's rows, and `call`, a compaction summary on the same binding,
 * gate and pricing that writes no row (its usage rides the edit its caller
 * lands).
 */

import {
  Clock,
  Context,
  Effect,
  Exit,
  type FileSystem,
  Layer,
  ScopedRef,
  Stream,
} from 'effect';
import {
  ModelError,
  type TurnEvent,
  type TurnRequest,
  type TurnResult,
} from '@texra-ai/llm';

import { saveModelIOIfEnabled } from '@agent/debug/debugMessageSaver';
import {
  logContextManagementEvent,
  logProviderError,
} from '@agent/trace/traceLogs';
import {
  routeFailureOf,
  type CallFailure,
} from '@agent/runtime/modelAccess/failureInfo';
import {
  ModelAccess,
  type BoundModel,
} from '@agent/runtime/modelAccess/ModelAccess';
import { RouteUnavailable } from '@common/errors/agentErrors';
import { modelFailureOf } from '@common/errors/sdkError/providerErrorFormat';
import { SessionRoots } from '@platform/rootedFs';
import { roundedUtilizationPercent } from '@shared/runs/contextUtilization';
import {
  MESSAGE_TYPES,
  type InvocationRef,
  type ModelFailure,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import type { HistoryMessage } from '@shared/session/historyTurns';
import type { AcceptedOperation } from '@shared/session/inFlight';
import { turnText } from '@shared/session/runFacts';
import { readCause } from './causeReading';
import {
  SessionLog,
  type CellError,
  type RunCell,
} from '@shared/session/runHistory';
import type { StateReadFailed } from '@shared/config/settings';
import type { RunState } from '@shared/session/runState';
import { UsageLog } from '@shared/usageLog';

import {
  resendDelayMs,
  resendWaitMessage,
  RouteAnswered,
  RouteRetries,
} from './ModelRetryGate';
import { AgentRun } from './run/AgentRun';
import { callModel, type ModelCallResult } from './run/modelCall';
import { observeBackground, submitAndObserve } from './run/backgroundTurn';
import { contextTokens, outputBudget } from './run/contextTokens';
import { priceTurnUsage, reportUsage, usageAgentName } from './run/pricing';
import {
  acceptedTurn,
  chainedContinuation,
  checkRecordedRequest,
  requestContext,
  type InvokeRequest,
} from './run/recordedRequest';
import { providerMessages } from './providerMessages';
import { dispatchFact, localCallsOf } from './run/tools';
import type { SessionServices } from './rootLaunch';

const EMPTY_RESPONSE_ERROR_MESSAGE =
  'Model response was empty or aborted; this may indicate a server issue or network problem.';

/** The monotonic clock in milliseconds. A response time is the difference
 *  of two readings, which a wall-clock step cannot make negative. */
const monotonicMillis = Effect.map(
  Clock.monotonicTimeNanos,
  (nanos) => Number(nanos) / 1e6,
);

interface InvocationResponse {
  readonly kind: 'response';
  readonly state: RunState;
}

/** A turn's end: its response, or the failure that ended it once no
 *  attempt follows. */
type InvocationOutcome =
  | InvocationResponse
  | {
      readonly kind: 'failed';
      readonly state: RunState;
      readonly error: ModelFailure;
    };

/**
 * The run history failures `invoke` can hand back: a write or read of the
 * run's rows, or of its settings. The dispatch (`loop/toolUseDispatch`) and
 * a background attempt fail with the same union.
 */
export type InvokeError = CellError | StateReadFailed | DatabaseReadFailed;

/** What one attempt reads: its files, and its run's session. */
type AttemptServices = FileSystem.FileSystem | SessionServices;

/** A failed attempt: llm's verdict, or no route to send it on. */
const isCallFailure = (error: unknown): error is CallFailure =>
  error instanceof ModelError || error instanceof RouteUnavailable;

/** One failure of an attempt. */
interface AttemptFailure {
  readonly error: CallFailure;
}

/** The step after a failed attempt: another attempt (`retry`, or `unchain`,
 *  which also drops the continuation the vendor no longer holds), or the
 *  end of the turn (`stop`). */
type StepAfterFailure = 'retry' | 'unchain' | 'stop';

export class ModelInvoker extends Context.Service<
  ModelInvoker,
  {
    /**
     * One turn. It answers with the turn's `response`, already committed
     * with its dispatch facts and priced usage before any tool runs, or
     * with `failed`, its error and the run's state once no attempt follows.
     * A failed attempt is resent automatically under the process's
     * `ModelRetryGate` while the turn's budget lasts, then the turn ends;
     * the attempts and their failures are kept in memory, as Codex and
     * opencode keep them, so a resume sends the turn anew. An accepted
     * background operation is the one part the rows hold: a resume observes
     * it, never resubmits it.
     */
    readonly invoke: (
      cell: RunCell,
      request: InvokeRequest,
    ) => Effect.Effect<InvocationOutcome, InvokeError, AttemptServices>;
    /** A compaction summary: one call off the rows, on the run's binding.
     *  Its messages are the history's, media by address; the call resolves
     *  them. */
    readonly call: (
      request: Omit<TurnRequest, 'messages'> & {
        readonly messages: readonly HistoryMessage[];
      },
    ) => Effect.Effect<ModelCallResult, CallFailure | DatabaseReadFailed>;
  }
>()('@texra-ai/worldline/agent/ModelInvoker') {}

/**
 * Build a request service for one run; its model is run-owned, and every row
 * it writes goes through the run cell the loop hands each invocation.
 */
export const modelInvokerLayer = (): Layer.Layer<
  ModelInvoker,
  never,
  AgentRun | UsageLog | ModelAccess | RouteRetries | SessionServices
> =>
  Layer.effect(
    ModelInvoker,
    Effect.gen(function* () {
      const run = yield* AgentRun;
      const { runId, logger } = run;
      const log = yield* SessionLog;
      const roots = yield* SessionRoots;
      const aggregateId = runId;
      const usageLog = yield* UsageLog;
      /** When each attempt was sent, by its reference, for pricing a failure
       *  the provider billed by the time it took. */
      const attemptStarts = new WeakMap<InvocationRef, number>();
      const gate = yield* RouteRetries;
      const attribution = {
        agentName: usageAgentName(run.config),
        runId,
      };

      const saveDebug = (
        object: unknown,
        objectType: 'messages' | 'response',
        invocation: InvocationRef,
        bound: BoundModel,
      ) =>
        saveModelIOIfEnabled({
          object,
          objectType,
          invocation,
          logger,
          modelName: bound.modelId,
          runId,
          roots,
        });

      /**
       * One attempt from its first event to its `response` row. Deltas
       * stream into the run's thinking and output handles, and the
       * completed result is kept. Then the handles close, a failed stream
       * classifies, an empty one is a malformed output, and a completed
       * turn is priced and committed as the `response` row before any
       * local tool runs. `started` is when the request went out, on
       * {@link monotonicMillis}.
       */
      const consume = Effect.fn('ModelInvoker.consume')(function* (
        cell: RunCell,
        invocation: InvocationRef,
        bound: BoundModel,
        started: number,
        events: Stream.Stream<TurnEvent, ModelError | InvokeError, SessionLog>,
      ): Effect.fn.Return<
        InvocationResponse,
        ModelError | InvokeError,
        FileSystem.FileSystem | SessionLog
      > {
        const trace = {
          thinking: logger.openStream(MESSAGE_TYPES.THINKING),
          output: logger.openStream(MESSAGE_TYPES.MODEL_RESPONSE),
        };
        // What the events leave behind: the completed turn if it arrived.
        const completed: { value: TurnResult | null } = { value: null };
        const onEvent = (event: TurnEvent) =>
          Effect.sync(() => {
            switch (event.kind) {
              // The provider's name for the response: no row records it, an
              // accepted background operation carries its own.
              case 'identified':
                return;
              case 'delta':
                if (event.part === 'reasoning') {
                  trace.thinking.append(event.text);
                } else {
                  trace.output.append(event.text);
                }
                return;
              case 'completed':
                completed.value = event.result;
                return;
            }
          });
        const streamed = yield* Effect.exit(Stream.runForEach(events, onEvent));
        if (Exit.isFailure(streamed)) {
          trace.thinking.finalize(undefined);
          trace.output.finalize();
          const failed = readCause(runId, streamed.cause);
          switch (failed.kind) {
            case 'interrupted':
              return yield* Effect.interrupt;
            case 'refused':
              return yield* failed.rejection;
            case 'defect':
              return yield* Effect.die(failed.defect);
            case 'error':
              return yield* failed.error;
          }
        }
        const responseTimeMs = (yield* monotonicMillis) - started;
        const turn = completed.value;
        if (turn === null) {
          trace.thinking.finalize(undefined);
          trace.output.finalize();
          return yield* new ModelError({
            kind: 'provider-rejection',
            message: EMPTY_RESPONSE_ERROR_MESSAGE,
          });
        }
        const text = turnText(turn);
        const reasoning = turn.content
          .flatMap((part) =>
            part.kind === 'reasoning'
              ? (part.content ?? part.summary).map((piece) => piece.text)
              : [],
          )
          .join('\n');
        trace.thinking.finalize(reasoning === '' ? undefined : reasoning);
        trace.output.finalize(text);
        yield* saveDebug(turn, 'response', invocation, bound);
        const usage = priceTurnUsage(bound, turn.usage);
        const responseId = crypto.randomUUID();
        const registry = (yield* ScopedRef.get(run.steps))?.tools.registry;
        const calls = localCallsOf(turn.content).map((call) =>
          dispatchFact(call, registry),
        );
        // The completed turn, committed once before any local tool runs; it
        // ends an accepted background operation in the run state.
        const next = yield* cell.append([
          {
            type: 'model.message',
            aggregateId,
            payload: {
              kind: 'response',
              responseId,
              invocation,
              turn,
              calls,
              usage,
            },
          },
        ]);
        const contextSize = contextTokens(next);
        if (contextSize > 0 && bound.config.contextWindow > 0) {
          logger.emit({
            type: 'context.state',
            inputTokens: contextSize,
            contextWindow: bound.config.contextWindow,
          });
        }
        yield* reportUsage(
          usageLog,
          bound,
          turn.usage,
          responseTimeMs,
          attribution,
          roots,
        );
        return { kind: 'response', state: next };
      });

      /**
       * One billed attempt: prepare, commit the context blobs it sends that
       * the rows do not hold yet, stream or submit-and-observe, commit the
       * `response` row. `chained` is false for the resend after a lost
       * chain, which carries no continuation. Preparation and the events run
       * interruptible; every append is the cell's, masked.
       */
      const attemptOnce = Effect.fn('ModelInvoker.attempt')(function* (
        cell: RunCell,
        invocation: InvocationRef,
        request: InvokeRequest,
        bound: BoundModel,
        chained: boolean,
      ): Effect.fn.Return<
        InvocationResponse,
        ModelError | InvokeError,
        AttemptServices
      > {
        const state = yield* cell.current;
        const mode = bound.model.background ? 'background' : 'foreground';
        yield* saveDebug(state.messages, 'messages', invocation, bound);
        // What the window leaves a foreground request (`outputBudget`); a
        // background one is the provider's to size.
        const { contextWindow } = bound.config;
        const budget =
          mode === 'background' ? null : outputBudget(state, bound);
        if (budget?.kind === 'overflow')
          return yield* new ModelError({
            kind: 'context-overflow',
            message: `Input is ${budget.inputTokens} tokens, which exceeds the model's context window of ${contextWindow} tokens.`,
          });
        const maxOutputTokens =
          budget?.kind === 'reduced' ? budget.maxOutputTokens : undefined;
        if (budget?.kind === 'reduced')
          logContextManagementEvent(
            logger,
            `Token count (${budget.inputTokens}) + max output tokens (${budget.limit}) exceeds context window (${contextWindow}). Reducing to ${maxOutputTokens}.`,
            {
              contextWindow,
              utilizationBefore: roundedUtilizationPercent(
                budget.inputTokens,
                contextWindow,
              ),
              originalMaxTokens: budget.limit,
              reducedMaxTokens: budget.maxOutputTokens,
            },
          );
        // The request an attempt accepts: the applied history with its media
        // resolved (the one read of media bytes), the caller's system and
        // tools, the run as its cache key, and the last response's
        // continuation while the binding matches its whole origin. A resume
        // rebuilds it from the same inputs; no row copies history.
        const resolved = yield* bound.model.prepareTurn({
          mode,
          ...(request.system !== undefined ? { system: request.system } : {}),
          messages: yield* providerMessages(state.messages, log.blobs),
          ...(request.tools !== undefined ? { tools: request.tools } : {}),
          ...(request.toolChoice !== undefined
            ? { toolChoice: request.toolChoice }
            : {}),
          ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
          ...(chained ? chainedContinuation(state, bound.origin) : {}),
          cacheKey: run.runId,
        });
        // The context the request sends, which the rows alone must rebuild:
        // the blobs they do not hold yet, before it goes out.
        const { sent, rows } = requestContext(
          run,
          bound.origin,
          resolved,
          chained,
        );
        yield* cell.append(rows);
        yield* checkRecordedRequest(run, resolved, sent);
        const started = yield* monotonicMillis;
        attemptStarts.set(invocation, started);
        // The response's first event is the route's answer: a recovery
        // probe opens its route there, not at the end of the turn.
        const answered = yield* RouteAnswered;
        return yield* consume(
          cell,
          invocation,
          bound,
          started,
          (resolved.mode === 'foreground'
            ? bound.model.streamTurn(resolved)
            : submitAndObserve(run, cell, resolved, invocation, bound, sent)
          ).pipe(Stream.onFirst(() => answered)),
        );
      });

      /**
       * A resumed attempt whose background operation the rows hold: observe
       * the turn they recorded under its recorded deadline, never resubmit;
       * unbilled, so outside the route gate.
       */
      const observeAccepted = Effect.fn('ModelInvoker.observeAccepted')(
        function* (
          cell: RunCell,
          bound: BoundModel,
          { ref, sent, operation, deadlineAtMs }: AcceptedOperation,
        ): Effect.fn.Return<
          InvocationResponse,
          ModelError | InvokeError,
          AttemptServices
        > {
          const background = bound.model.background;
          if (background === undefined) {
            return yield* new ModelError({
              kind: 'invalid-request',
              message:
                'The run resumed onto a model that cannot observe its accepted background operation.',
            });
          }
          const resolved = yield* acceptedTurn(
            yield* cell.current,
            sent,
            log.blobs,
          );
          return yield* consume(
            cell,
            ref,
            bound,
            yield* monotonicMillis,
            observeBackground(run, cell, background, resolved, ref, {
              operation,
              deadlineAtMs,
            }),
          );
        },
      );

      /** Note the failure of attempt `ref` and the step after it: log one
       *  that ends the turn, and report the usage of a response the provider
       *  billed before refusing it. No row records either. */
      const noteFailure = Effect.fn('ModelInvoker.failed')(function* (
        ref: InvocationRef,
        error: CallFailure,
        next: StepAfterFailure,
        bound: BoundModel,
      ) {
        const failure = modelFailureOf(error, bound.config.provider);
        if (next === 'stop')
          yield* logProviderError(
            logger,
            'Model request failed',
            failure,
            error.cause,
          );
        const started = attemptStarts.get(ref);
        if (
          error instanceof ModelError &&
          error.usage !== undefined &&
          started !== undefined
        )
          yield* reportUsage(
            usageLog,
            bound,
            error.usage,
            (yield* monotonicMillis) - started,
            attribution,
            roots,
          );
        return failure;
      });

      /**
       * Make one attempt on `bound`: a send under the process's route gate,
       * so every run on one credential shares cooling, or the observation of
       * the accepted operation, unbilled, outside it. An interruption stays
       * the run's and a refused write its own; anything else is a defect.
       */
      const tryAttempt = (
        cell: RunCell,
        request: InvokeRequest,
        accepted: AcceptedOperation | null,
        ref: InvocationRef,
        bound: BoundModel,
        chained: boolean,
      ): Effect.Effect<
        { readonly ok: InvocationResponse } | AttemptFailure,
        InvokeError,
        AttemptServices
      > =>
        Effect.exit(
          accepted === null
            ? gate.withRoutes(bound.routes)(
                attemptOnce(cell, ref, request, bound, chained),
              )
            : observeAccepted(cell, bound, accepted),
        ).pipe(
          Effect.flatMap(
            (
              exit,
            ): Effect.Effect<
              { readonly ok: InvocationResponse } | AttemptFailure,
              InvokeError
            > => {
              if (Exit.isSuccess(exit))
                return Effect.succeed({ ok: exit.value });
              const failed = readCause(runId, exit.cause);
              switch (failed.kind) {
                case 'interrupted':
                  return Effect.interrupt;
                case 'refused':
                  return Effect.fail(failed.rejection);
                case 'defect':
                  return Effect.die(failed.defect);
                case 'error':
                  return isCallFailure(failed.error)
                    ? Effect.succeed({ error: routeFailureOf(failed.error) })
                    : Effect.fail(failed.error);
              }
            },
          ),
        );

      /**
       * Drive one turn to its response or its end: observe the accepted
       * operation a resume finds, else send; when an attempt fails, decide in
       * memory what follows it. A failed observation retires its operation
       * (the work it watched was billed, so it is not resubmitted unasked)
       * and ends the turn; resuming the run sends it anew.
       */
      const invoke = Effect.fn('ModelInvoker.invoke')(function* (
        cell: RunCell,
        request: InvokeRequest,
      ): Effect.fn.Return<InvocationOutcome, InvokeError, AttemptServices> {
        const retries = (yield* ScopedRef.get(run.model)).automaticRetries;
        const invocationId = crypto.randomUUID();
        let chained = true;
        let retried = 0;
        for (let attempt = 1; ; attempt += 1) {
          const { accepted } = yield* cell.current;
          const ref = accepted?.ref ?? { invocationId, attempt };
          const bound = yield* ScopedRef.get(run.model);
          const tried = yield* tryAttempt(
            cell,
            request,
            accepted,
            ref,
            bound,
            chained,
          );
          if ('ok' in tried) return tried.ok;
          const { error } = tried;
          if (accepted !== null)
            yield* cell.append([
              {
                type: 'model.message',
                aggregateId,
                payload: { kind: 'retired', invocation: ref },
              },
            ]);
          // A lost chain is resent once without its continuation, outside
          // the budget; a failure llm says may pass is resent while the budget
          // lasts. A failed observation always ends the turn.
          const sent = accepted === null && error instanceof ModelError;
          const next: StepAfterFailure =
            sent && chained && error.kind === 'continuation-gone'
              ? 'unchain'
              : sent && error.retryable && retried < retries
                ? 'retry'
                : 'stop';
          const failure = yield* noteFailure(ref, error, next, bound);
          if (next === 'stop')
            return {
              kind: 'failed',
              state: yield* cell.current,
              error: failure,
            };
          // The pause before an automatic resend, unchained or not.
          const delayMs = resendDelayMs(error);
          if (next === 'unchain') {
            // For this turn only: a turn that fails after it leaves the lost
            // continuation on the rows, and the next turn's first send finds
            // it gone again and unchains, as this one did.
            chained = false;
            logger.warn(
              `Chained response gone (${error.message}); retrying once with the full transcript.`,
            );
          } else {
            retried += 1;
            logger.debug(resendWaitMessage(delayMs), {
              data: error.message,
            });
          }
          if (delayMs > 0) yield* Effect.sleep(delayMs);
        }
      });

      /** A compaction summary on the run's binding; its caller lands it. */
      const call: ModelInvoker['Service']['call'] = (request) =>
        Effect.flatMap(
          providerMessages(request.messages, log.blobs),
          (messages) =>
            callModel({
              binding: ScopedRef.get(run.model),
              request: { ...request, messages },
              settings: roots,
              attribution,
              debug: (message) => Effect.sync(() => logger.debug(message)),
            }).pipe(
              Effect.provideService(UsageLog, usageLog),
              Effect.provideService(RouteRetries, gate),
            ),
        );

      return { invoke, call };
    }),
  );
