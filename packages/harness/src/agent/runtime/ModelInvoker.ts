/**
 * The one service that touches the llm `Model` for a run: `invoke`, a turn
 * on the run's rows, and `call`, a side request on the same binding and
 * pricing (a compaction summary, a follow-up suggestion) that writes no row:
 * its usage rides the row its caller commits.
 */

import {
  Clock,
  Context,
  Duration,
  Effect,
  Equal,
  Exit,
  type FileSystem,
  HashMap,
  Layer,
  ScopedRef,
  Stream,
} from 'effect';
import {
  ModelError,
  persistentDeadlineExpired,
  type TurnEvent,
  type TurnRequest,
  type TurnResult,
} from '@texra-ai/llm';

import { saveModelIOIfEnabled } from '@agent/debug/debugMessageSaver';
import { withLogChannel } from '@logger/effectLog';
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
  subscriptionDeadline,
  type BoundModel,
} from '@agent/runtime/modelAccess/ModelAccess';
import { modelFailureOf } from '@common/errors/sdkError/providerErrorFormat';
import { SessionRoots } from '@platform/rootedFs';
import { roundedUtilizationPercent } from '@shared/runs/contextUtilization';
import {
  MESSAGE_TYPES,
  responseStreamId,
  type InvocationRef,
  type ModelFailure,
  type SentRequest,
  type StreamKind,
  type TokenUsageStats,
  usedUpPlanOf,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import {
  measureMessages,
  type HistoryMessage,
} from '@shared/session/historyTurns';
import type { AcceptedOperation } from '@shared/session/inFlight';
import { readCause } from './causeReading';
import {
  SessionLog,
  SessionViewAccess,
  type CellError,
  type RunCell,
} from '@shared/session/runHistory';
import type { StateReadFailed } from '@shared/config/settings';
import { rootRunOf, runViewOf } from '@shared/session/sessionView';
import type { RunState } from '@shared/session/runState';
import { UsageLog } from '@shared/usageLog';

import { resendDelayMs, resendWaitMessage } from './resend';
import { RunRegistry } from './runRegistry';
import { AgentRun } from './run/AgentRun';
import { callModel, type ModelCallResult } from './run/modelCall';
import {
  observeBackground,
  retireBackground,
  submitAndObserve,
} from './run/backgroundTurn';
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

const CHANNEL = 'ModelInvoker';

const EMPTY_RESPONSE_ERROR_MESSAGE =
  'Model response was empty or aborted; this may indicate a server issue or network problem.';

// Between edits a cell only appends, so the model's immutable messages
// remain a prefix. A run waiting for input need not retain the media bytes.
// If the prefix was collected, the next request rebuilds it from the rows.
interface PreparedMessages {
  readonly editedAt: RunState['messagesEditedAt'];
  readonly count: number;
  readonly messages: WeakRef<TurnRequest['messages']>;
}

interface InvocationResponse {
  readonly kind: 'response';
  readonly state: RunState;
  /** The response's priced usage; null when the provider reported none. */
  readonly usage: TokenUsageStats | null;
}

/** Only a failed send can recover by compacting. A retired operation
 *  has already been accepted for billing. */
type InvocationOutcome =
  | InvocationResponse
  | {
      readonly kind: 'failed' | 'retired';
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
     * with the failure of a send (`failed`) or observation (`retired`).
     * A failed attempt is resent automatically, under a backoff the turn
     * counts for itself, while its budget lasts, then the turn ends;
     * the attempts and their failures are kept in memory, as Codex and
     * opencode keep them, so a resume sends the turn anew unless the
     * provider accepted a background operation. A resume observes that
     * operation, never resubmits it.
     */
    readonly invoke: (
      cell: RunCell,
      request: InvokeRequest | AcceptedOperation,
    ) => Effect.Effect<InvocationOutcome, InvokeError, AttemptServices>;
    /** One call off the rows, on the run's binding: a compaction summary or
     *  the messages a person may send next. Its messages are the history's,
     *  media by address; the call resolves them. */
    readonly call: (
      request: Omit<TurnRequest, 'messages' | 'cacheKey'> & {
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
  AgentRun | UsageLog | ModelAccess | SessionServices
> =>
  Layer.effect(
    ModelInvoker,
    Effect.gen(function* () {
      const run = yield* AgentRun;
      const { runId, logger } = run;
      // A child or fork can reuse a common prefix. Share only the routing
      // key: history, continuations and charges belong to this run.
      const { parent, provenance } = run.entry.start;
      let cacheKey = parent?.id ?? provenance?.from.id ?? runId;
      if (parent || provenance) {
        // The current run need not be registered yet. Each source's root
        // skips all intermediate children (including background scripts).
        // Follow forks of roots, stopping at a removed source or a cycle.
        const listing = (yield* SessionViewAccess).reader.current().listing;
        for (let left = HashMap.size(listing.runs); left > 0; left--) {
          const root = rootRunOf(listing, runViewOf(listing, cacheKey));
          if (!root) break;
          cacheKey = root.forkedFrom?.id ?? root.id;
          if (!root.forkedFrom) break;
        }
      }
      const recordRequest = requestContext(run);
      const prepared = new WeakMap<RunCell, PreparedMessages>();
      const log = yield* SessionLog;
      const roots = yield* SessionRoots;
      const runs = yield* RunRegistry;
      const access = yield* ModelAccess;
      const aggregateId = runId;
      const usageLog = yield* UsageLog;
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
       * stream live into the transcript rows the response fills once
       * committed (`responseStreamId`), and the completed result is kept.
       * A failed or empty stream leaves no response. A completed turn is
       * priced and committed before any local tool runs. Time the stream
       * here so a resumed retrieval can report its own usage and duration.
       */
      const consume = Effect.fn('ModelInvoker.consume')(function* (
        cell: RunCell,
        invocation: InvocationRef,
        bound: BoundModel,
        sent: SentRequest,
        events: Stream.Stream<TurnEvent, ModelError | InvokeError, SessionLog>,
      ): Effect.fn.Return<
        InvocationResponse,
        ModelError | InvokeError,
        FileSystem.FileSystem | SessionLog
      > {
        const responseId = crypto.randomUUID();
        const stream = (kind: StreamKind) =>
          logger.openStream(kind, responseStreamId(responseId, kind));
        const trace = {
          thinking: stream(MESSAGE_TYPES.THINKING),
          output: stream(MESSAGE_TYPES.MODEL_RESPONSE),
        };
        /** No response fills what the attempt streamed: it was only shown. */
        const endStreams = () => {
          trace.thinking.end();
          trace.output.end();
        };
        // What the events leave behind: the completed turn if it arrived.
        const completed: { value: TurnResult | null } = { value: null };
        const onEvent = (event: TurnEvent) =>
          Effect.sync(() => {
            switch (event.kind) {
              // The completed turn or accepted operation carries the id.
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
        const [elapsed, streamed] = yield* Effect.timed(
          Effect.exit(Stream.runForEach(events, onEvent)),
        );
        const report = (usage: TurnResult['usage']) =>
          reportUsage(
            usageLog,
            bound,
            usage,
            Duration.toMillis(elapsed),
            attribution,
            roots,
          );
        if (Exit.isFailure(streamed)) {
          endStreams();
          const failed = readCause(runId, streamed.cause);
          if (
            failed.kind === 'error' &&
            failed.error instanceof ModelError &&
            failed.error.usage !== undefined
          )
            yield* report(failed.error.usage);
          return yield* Effect.failCause(streamed.cause);
        }
        const turn = completed.value;
        if (turn === null) {
          endStreams();
          return yield* new ModelError({
            kind: 'provider-rejection',
            message: EMPTY_RESPONSE_ERROR_MESSAGE,
          });
        }
        yield* saveDebug(turn, 'response', invocation, bound);
        const usage = priceTurnUsage(bound, turn.usage);
        const registry = (yield* ScopedRef.get(run.steps))?.tools.registry;
        const calls = localCallsOf(turn.content).map((call) =>
          dispatchFact(call.name, registry),
        );
        // Even a background submission can complete without an acceptance
        // row. Record the request once, with the first durable result.
        const next = yield* cell.append(({ accepted }) => [
          {
            type: 'model.message',
            aggregateId,
            payload: {
              kind: 'response',
              responseId,
              invocation,
              ...(accepted === null && { sent }),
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
        yield* report(turn.usage);
        return { kind: 'response', state: next, usage };
      });

      /**
       * One billed attempt: prepare, commit the context blobs it sends that
       * the rows do not hold yet, stream or submit-and-observe, commit the
       * `response` row. A resend after a lost chain omits its continuation.
       * Preparation and the events run interruptible. The cell masks
       * every append.
       */
      const attemptOnce = Effect.fn('ModelInvoker.attempt')(function* (
        cell: RunCell,
        invocation: InvocationRef,
        request: InvokeRequest,
        bound: BoundModel,
        allowContinuation: boolean,
      ): Effect.fn.Return<
        InvocationResponse,
        ModelError | InvokeError,
        AttemptServices
      > {
        const state = yield* cell.current;
        const deadline = subscriptionDeadline(bound, state.turnStartedAt);
        if (
          deadline !== undefined &&
          (yield* Clock.currentTimeMillis) >= deadline
        )
          return yield* persistentDeadlineExpired();
        const mode = bound.model.background ? 'background' : 'foreground';
        yield* saveDebug(state.messages, 'messages', invocation, bound);
        // What the window leaves a foreground request (`outputBudget`); a
        // background one is the provider's to size.
        const { contextWindow } = bound.config;
        const budget =
          mode === 'background'
            ? null
            : outputBudget(contextTokens(state), bound);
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
        // tools, the cache key, and the last response's
        // continuation when its origin matches and the route accepts it.
        // A resume rebuilds the request from the same inputs.
        const previous = prepared.get(cell);
        const history = previous?.messages.deref();
        const prefix =
          previous &&
          previous.editedAt === state.messagesEditedAt &&
          history?.length === previous.count &&
          previous.count <= state.messages.length
            ? history
            : undefined;
        // A resume can keep its origin but turn off server storage. Record
        // an omitted continuation only when the history actually has one.
        const inherited = chainedContinuation(state, bound.origin);
        const chained =
          allowContinuation || inherited.continuation === undefined;
        const resolved = yield* bound.model.prepareTurn({
          mode,
          ...(request.system !== undefined ? { system: request.system } : {}),
          messages: yield* providerMessages(state, log.blobs, prefix),
          ...(request.tools !== undefined ? { tools: request.tools } : {}),
          ...(request.toolChoice !== undefined
            ? { toolChoice: request.toolChoice }
            : {}),
          ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
          ...(chained ? inherited : {}),
          cacheKey,
        });
        prepared.set(cell, {
          editedAt: state.messagesEditedAt,
          count: state.messages.length,
          messages: new WeakRef(resolved.messages),
        });
        // The context the request sends, which the rows alone must rebuild:
        // the blobs they do not hold yet, before it goes out.
        const { sent, rows } = recordRequest(state, resolved, chained);
        if (rows.length > 0) yield* cell.append(rows);
        yield* checkRecordedRequest(run, resolved, sent);
        return yield* consume(
          cell,
          invocation,
          bound,
          sent,
          resolved.mode === 'foreground'
            ? bound.model.streamTurn(resolved)
            : submitAndObserve(run, cell, resolved, invocation, bound, sent),
        );
      });

      /**
       * A resumed attempt whose background operation the rows hold: observe
       * the turn they recorded under its recorded deadline, never resubmit.
       */
      const observeAccepted = Effect.fn('ModelInvoker.observeAccepted')(
        function* (
          cell: RunCell,
          bound: BoundModel,
          accepted: AcceptedOperation,
        ): Effect.fn.Return<
          InvocationResponse,
          ModelError | InvokeError,
          AttemptServices
        > {
          const background = bound.model.background;
          // Activation checked the binding before the run opened.
          if (background === undefined)
            return yield* Effect.die(
              'The accepted response lost its background binding.',
            );
          const resolved = yield* acceptedTurn(
            yield* cell.current,
            accepted,
            log.blobs,
          );
          return yield* consume(
            cell,
            accepted.invocation,
            bound,
            accepted,
            observeBackground(run, cell, background, resolved, accepted),
          );
        },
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
        request: InvokeRequest | AcceptedOperation,
      ): Effect.fn.Return<InvocationOutcome, InvokeError, AttemptServices> {
        const bound = yield* ScopedRef.get(run.model);
        const observing = 'operation' in request;
        let ref = observing
          ? request.invocation
          : { invocationId: crypto.randomUUID(), attempt: 1 };
        let allowContinuation = bound.acceptsContinuation;
        let retried = 0;
        for (;;) {
          const tried = yield* Effect.exit(
            observing
              ? observeAccepted(cell, bound, request)
              : attemptOnce(cell, ref, request, bound, allowContinuation),
          );
          if (Exit.isSuccess(tried)) return tried.value;
          const failed = readCause(runId, tried.cause);
          switch (failed.kind) {
            case 'interrupted':
              return yield* Effect.interrupt;
            case 'refused':
              return yield* failed.rejection;
            case 'defect':
              return yield* Effect.die(failed.defect);
            case 'error':
              if (!(failed.error instanceof ModelError))
                return yield* failed.error;
          }
          const error = routeFailureOf(failed.error);
          // A send can commit acceptance before retrieval fails. Row decoding
          // copies the ref, so match the invocation and attempt by value.
          const state = yield* cell.current;
          const accepted = Equal.equals(state.accepted?.invocation, ref);
          // A lost chain is resent once without its continuation, outside
          // the budget; a failure llm says may pass is resent while the budget
          // lasts. A failed observation always ends the turn.
          const canResend = !accepted && error instanceof ModelError;
          const next: StepAfterFailure =
            canResend && allowContinuation && error.kind === 'continuation-gone'
              ? 'unchain'
              : canResend && error.retryable && retried < bound.automaticRetries
                ? 'retry'
                : 'stop';
          if (next === 'stop') {
            const finalState = accepted
              ? yield* retireBackground(cell, ref)
              : state;
            const stated = modelFailureOf(error, bound.config.provider);
            const plan = usedUpPlanOf(stated)?.plan;
            // A plan's reply can say it ran out and not until when.
            const failure =
              stated.source === 'model' &&
              plan !== undefined &&
              stated.quota?.resetsInMs === undefined
                ? {
                    ...stated,
                    quota: {
                      plan,
                      resetsInMs: yield* access.planResetsInMs(plan),
                    },
                  }
                : stated;
            yield* logProviderError(
              logger,
              'Model request failed',
              failure,
              error.cause,
            );
            return {
              kind: accepted ? 'retired' : 'failed',
              state: finalState,
              error: failure,
            };
          }
          // The pause before an automatic resend, unchained or not.
          const delayMs = yield* resendDelayMs(error, retried + 1);
          if (next === 'unchain') {
            // For this turn only: a turn that fails after it leaves the lost
            // continuation on the rows, and the next turn's first send finds
            // it gone again and unchains, as this one did.
            allowContinuation = false;
            logger.warn(
              `Chained response gone (${error.message}); retrying once with the full transcript.`,
            );
          } else {
            retried += 1;
            yield* Effect.logDebug(resendWaitMessage(delayMs)).pipe(
              Effect.annotateLogs({ data: error.message }),
              withLogChannel(CHANNEL),
            );
          }
          const pause = Effect.sleep(delayMs);
          yield* next === 'retry'
            ? runs.retrying(
                {
                  runId,
                  failure: modelFailureOf(error, bound.config.provider),
                  attempt: retried,
                  of: bound.automaticRetries,
                  at: (yield* Clock.currentTimeMillis) + Math.round(delayMs),
                },
                pause,
              )
            : pause;
          ref = { ...ref, attempt: ref.attempt + 1 };
        }
      });

      /** A call on the run's binding whose caller records what it answered. */
      const call: ModelInvoker['Service']['call'] = (request) =>
        Effect.flatMap(
          providerMessages(
            {
              messages: request.messages,
              messageStats: measureMessages(request.messages),
            },
            log.blobs,
          ),
          (messages) =>
            Effect.flatMap(ScopedRef.get(run.model), (bound) =>
              callModel({
                bound,
                request: { ...request, messages, cacheKey },
                settings: roots,
                attribution,
              }),
            ).pipe(Effect.provideService(UsageLog, usageLog)),
        );

      return { invoke, call };
    }),
  );
