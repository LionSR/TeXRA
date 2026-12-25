/**
 * The one service that touches the llm `Model` for a run: `invoke`, a turn
 * on the run's rows, and `call`, a side request on the same binding and
 * pricing (a compaction summary, a follow-up suggestion) that writes no row:
 * its usage rides the row its caller commits.
 */

import {
  type Cause,
  Clock,
  Context,
  Duration,
  Effect,
  Equal,
  Exit,
  type FileSystem,
  HashMap,
  Layer,
  Ref,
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
import { logContextManagementEvent, logRunError } from '@agent/trace/traceLogs';
import {
  ModelAccess,
  subscriptionDeadline,
  type BoundModel,
} from '@agent/runtime/modelAccess/ModelAccess';
import { modelFailureOf } from '@common/errors/failureVerdict';
import { SessionRoots } from '@platform/workspaceRoots';
import { roundedUtilizationPercent } from '@shared/runs/contextUtilization';
import {
  type HistoryMessage,
  MESSAGE_TYPES,
  responseStreamId,
  type InvocationRef,
  type ModelFailure,
  type TokenUsageStats,
  usedUpPlanOf,
} from '@shared/schemas';
import type { DatabaseReadFailed } from '@shared/session/database';
import { measureMessages } from '@shared/session/historyTurns';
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

import { resending } from './resend';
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
  type InvokeRequest,
} from './run/requestContext';
import { providerMessages } from './providerMessages';
import { dispatchFact } from './run/tools';
import type { SessionServices } from './rootLaunch';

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
    ) => Effect.Effect<ModelCallResult, ModelError | DatabaseReadFailed>;
  }
>()('@texra-ai/worldline/agent/ModelInvoker') {
  /**
   * Build a request service for one run; its model is run-owned, and every row
   * it writes goes through the run cell the loop hands each invocation. A
   * function, so each run builds a layer of its own: a memo map shares one
   * layer value with every build that inherits it.
   */
  static readonly layer = (): Layer.Layer<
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
          events: Stream.Stream<
            TurnEvent,
            ModelError | InvokeError,
            SessionLog
          >,
        ): Effect.fn.Return<
          InvocationResponse,
          ModelError | InvokeError,
          FileSystem.FileSystem | SessionLog
        > {
          const log = yield* SessionLog;
          const responseId = crypto.randomUUID();
          /** No response fills what the attempt streamed: it was only shown. */
          const endStreams = Effect.forEach(
            [MESSAGE_TYPES.THINKING, MESSAGE_TYPES.MODEL_RESPONSE] as const,
            (kind) => log.endStream(runId, responseStreamId(responseId, kind)),
            { discard: true },
          );
          // What the events leave behind: the completed turn if it arrived.
          const completed = yield* Ref.make<TurnResult | null>(null);
          const onEvent = (event: TurnEvent): Effect.Effect<void> => {
            switch (event.kind) {
              // The completed turn or accepted operation carries the id.
              case 'identified':
                return Effect.void;
              case 'delta': {
                const kind =
                  event.part === 'reasoning'
                    ? MESSAGE_TYPES.THINKING
                    : MESSAGE_TYPES.MODEL_RESPONSE;
                const id = responseStreamId(responseId, kind);
                return log.streamText(runId, { id, kind, text: event.text });
              }
              case 'completed':
                return Ref.set(completed, event.result);
            }
          };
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
            yield* endStreams;
            const failed = readCause(runId, streamed.cause);
            if (
              failed.kind === 'error' &&
              failed.error instanceof ModelError &&
              failed.error.usage !== undefined
            )
              yield* report(failed.error.usage);
            return yield* Effect.failCause(streamed.cause);
          }
          const turn = yield* Ref.get(completed);
          if (turn === null) {
            yield* endStreams;
            return yield* new ModelError({
              kind: 'provider-rejection',
              message: EMPTY_RESPONSE_ERROR_MESSAGE,
            });
          }
          yield* saveDebug(turn, 'response', invocation, bound);
          const usage = priceTurnUsage(bound, turn.usage);
          const registry = (yield* ScopedRef.get(run.steps))?.tools.registry;
          const calls = turn.content
            .filter((part) => part.kind === 'local-call')
            .map((part) => dispatchFact(part.name, registry));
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
            yield* logger.emit({
              type: 'context.state',
              inputTokens: contextSize,
              contextWindow: bound.config.contextWindow,
            });
          }
          yield* report(turn.usage);
          return { kind: 'response', state: next, usage };
        });

        /**
         * One billed attempt: prepare, stream or submit-and-observe, commit
         * the `response` row. A resend after a lost chain omits its continuation.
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
            yield* logContextManagementEvent(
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
          const resolved = yield* bound.model.prepareTurn({
            mode,
            ...(request.system !== undefined ? { system: request.system } : {}),
            messages: yield* providerMessages(state, log.blobs, prefix),
            ...(request.tools !== undefined ? { tools: request.tools } : {}),
            ...(request.toolChoice !== undefined
              ? { toolChoice: request.toolChoice }
              : {}),
            ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
            ...(allowContinuation && chainedContinuation(state, bound.origin)),
            cacheKey,
          });
          prepared.set(cell, {
            editedAt: state.messagesEditedAt,
            count: state.messages.length,
            messages: new WeakRef(resolved.messages),
          });
          return yield* consume(
            cell,
            invocation,
            bound,
            resolved.mode === 'foreground'
              ? bound.model.streamTurn(resolved)
              : submitAndObserve(run, cell, resolved, invocation, bound),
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
              observeBackground(run, cell, background, resolved, accepted),
            );
          },
        );

        /** End the turn on `error`, logged: a used-up plan's with the reset
         *  its reply left out, where its quota is known. */
        const endTurn = Effect.fn('ModelInvoker.endTurn')(function* (
          kind: 'failed' | 'retired',
          state: RunState,
          error: ModelError,
          bound: BoundModel,
        ): Effect.fn.Return<InvocationOutcome> {
          const stated = modelFailureOf(error, bound.config.provider);
          const used = usedUpPlanOf(stated);
          const failure =
            used !== undefined && used.resetAt === undefined
              ? {
                  ...stated,
                  quota: {
                    plan: used.plan,
                    resetAt: yield* access.planResetAt(
                      used.plan,
                      bound.account,
                    ),
                  },
                }
              : stated;
          yield* logRunError(logger, { kind: 'model', failure }, error);
          return { kind, state, error: failure };
        });

        /**
         * What a failed attempt means for its turn. One whose operation the
         * provider had accepted ends it and retires the operation: the work it
         * watched was billed, so it is not resubmitted unasked. Any other is
         * the attempt's failure, which may be resent.
         */
        const failedAttempt = Effect.fnUntraced(function* (
          cell: RunCell,
          ref: InvocationRef,
          bound: BoundModel,
          cause: Cause.Cause<ModelError | InvokeError>,
        ): Effect.fn.Return<
          InvocationOutcome,
          ModelError | InvokeError,
          AttemptServices
        > {
          const failed = readCause(runId, cause);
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
          // A send can commit acceptance before retrieval fails. Row decoding
          // copies the ref, so match the invocation and attempt by value.
          const { accepted } = yield* cell.current;
          return Equal.equals(accepted?.invocation, ref)
            ? yield* endTurn(
                'retired',
                yield* retireBackground(cell, ref),
                failed.error,
                bound,
              )
            : yield* failed.error;
        });

        /**
         * Drive one turn to its response or its end: observe the accepted
         * operation a resume finds, else send, and send again while a failure
         * may pass and the budget lasts.
         */
        const invoke = Effect.fn('ModelInvoker.invoke')(function* (
          cell: RunCell,
          request: InvokeRequest | AcceptedOperation,
        ): Effect.fn.Return<InvocationOutcome, InvokeError, AttemptServices> {
          const bound = yield* ScopedRef.get(run.model);
          const invocationId = crypto.randomUUID();
          let attempt = 0;
          let allowContinuation = bound.acceptsContinuation;
          const send = Effect.suspend(() => {
            if ('operation' in request)
              return Effect.catchCause(
                observeAccepted(cell, bound, request),
                (cause) =>
                  failedAttempt(cell, request.invocation, bound, cause),
              );
            attempt += 1;
            const ref = { invocationId, attempt };
            return Effect.catchCause(
              attemptOnce(cell, ref, request, bound, allowContinuation),
              (cause) => failedAttempt(cell, ref, bound, cause),
            );
          });
          // A lost chain is sent once more without its continuation, at once
          // and outside the budget. For this turn only: a turn that fails after
          // it leaves the lost continuation on the rows, and the next turn's
          // first send finds it gone again and unchains, as this one did.
          const sendUnchained = Effect.catch(send, (error) => {
            if (
              !(error instanceof ModelError) ||
              error.kind !== 'continuation-gone' ||
              !allowContinuation
            )
              return Effect.fail(error);
            allowContinuation = false;
            return Effect.andThen(
              logger.warn(
                `Chained response gone (${error.message}); retrying once with the full transcript.`,
              ),
              send,
            );
          });
          return yield* resending(
            sendUnchained,
            bound.automaticRetries,
            ({ error, ...retry }, pause) =>
              runs.retrying(
                {
                  ...retry,
                  runId,
                  failure: modelFailureOf(error, bound.config.provider),
                },
                pause,
              ),
          ).pipe(
            Effect.catch((error) =>
              error instanceof ModelError
                ? Effect.flatMap(cell.current, (state) =>
                    endTurn('failed', state, error, bound),
                  )
                : Effect.fail(error),
            ),
          );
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
}
