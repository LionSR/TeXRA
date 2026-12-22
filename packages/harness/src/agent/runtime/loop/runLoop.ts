/**
 * The tool-use program: one plain Effect loop over the run history, no cursor
 * and no graph. Durable phases are row data; the loop never holds its own
 * copy of the conversation, it continues from the state its run cell folds
 * back from every batch, which makes the live path and the resume path the
 * same function. Every write point below is one `cell.append`.
 *
 * The write points, in order: the opening batch of a fresh run (its message
 * and input, its `run.config` binding, `turn.ready`); `turn.begin`; per round
 * the invoker's `response` row (and, for background work, its `accepted`);
 * per barrier call its `tool.intent`; per finished call its `tool.result`
 * with its card; the delivering `append` with the complete tool group; a
 * follow-up consumed at a request or a nudge, each an `append`; `waiting` at
 * the turn's end, with the follow-up consumption; and the `run.end` at every
 * exit that ends the run. Every branch reads the run state: a run `waiting`
 * re-enters the wait (a batch consumed at `turn.ready` runs its turn), an
 * accepted background operation is observed again, a pending response
 * dispatches what is unfinished, and a committed text response runs its
 * policy.
 *
 * A run opened on a script (`AgentConfig.script`: a background script, a
 * plugin's program) opens on that one call, handed down in its opening batch
 * instead of asked of its model; its delivery ends the turn
 * (`results.final`).
 */

import * as path from 'node:path';

import { Clock, Effect, Exit, Ref, type Schema, ScopedRef } from 'effect';

import { buildOpeningSystemPrompt } from '@agent/prompt/PromptBuilder';
import { getDisplayedInstruction } from '@agent/runtime/sessionDescription';
import { logUserMessage } from '@agent/trace/traceLogs';
import { withLogChannel } from '@logger/effectLog';
import { ensureError } from '@utils/errors/errorMessage';
import { sha256 } from '@utils/core/idHash';
import { normalizeFilePath } from '@utils/core/pathBasics';
import { LaunchRefused } from '@common/errors/agentErrors';
import type { PluginError } from '@common/plugins/pluginManifest';
import { sourceLocationUnder } from '@common/storage/storageLayout';
import type {
  BoundModel,
  ModelAccess,
} from '@agent/runtime/modelAccess/ModelAccess';
import type { AgentsMdUnread } from '@agent/prompt/agentsMd';
import { Settings, type StateReadFailed } from '@shared/config/settings';
import { SessionRoots } from '@platform/rootedFs';
import {
  type CommitOrdinal,
  type MediaAttachmentKind,
  type StoredMedia,
  RUN_OUTCOME,
  type RunId,
  type RunOutcome,
  STRUCTURED_OUTPUT_TOOL_NAME,
  type ModelFailure,
  type TokenUsageStats,
  usedUpPlanOf,
} from '@shared/schemas';
import { MODEL_RETRY_AT_RESET_SETTING } from '@shared/state/stateSettings';
import {
  RunHistory,
  RunHistoryRefused,
  SessionViewAccess,
  type CellError,
  type RunCell,
} from '@shared/session/runHistory';
import { runViewOf } from '@shared/session/sessionView';
import { configRow } from '@shared/session/runFacts';
import { isResuming, type RunState } from '@shared/session/runState';
import { openingRequest } from '../messageText';
import { formatResultCount } from '@utils/text/stringUtils';

import { AgentRun } from '../run/AgentRun';
import {
  agentEditsAtBoundary,
  compactAfterOverflow,
  compactAtBoundary,
  type Unsummarized,
} from '../run/compaction';
import { suggestFollowUps } from '../run/followUpSuggestions';
import { type MediaReadError, mediaInputParts } from '../run/mediaInput';
import type { CallFailure } from '@common/errors/agentErrors';
import { sameModelOrigin, type InputPart } from '@texra-ai/llm';
import type { AcceptedOperation } from '@shared/session/inFlight';
import type { InvokeRequest } from '../run/recordedRequest';
import { type FollowUpBatch, sleepUntil } from '@agent/followUp/FollowUpReader';
import { claimFollowUps } from '../FollowUps';
import { withMessageSource } from '@shared/transcript/conversationFormat';
import { ModelInvoker } from '../ModelInvoker';
import { appendRow, handedDown, positionRow } from './rows';
import { dispatchPendingResponse } from './toolUseDispatch';
import { hooksOf } from './hooks';
import { activatedSkills, dispatchTools, stepFor } from './step';
import { applyPendingModelSwitch, rebindModel } from './modelSwitch';
import type { AgentRunServices } from '../runRegistry';
import type { RunReport } from '../childDelivery';

const FINAL_TOOL_INSTRUCTION = 'Submit the final structured output now.';

/** How long after a plan's stated reset its turn is sent again: a clock a
 *  little ahead of the provider's would only be told to wait once more. */
const RESET_MARGIN_MS = 60_000;

/** The run's cell, the commit that opened this activation and the
 *  reader that accepts commands for the loop. */
export interface ToolUseOpening {
  readonly followUps: Effect.Success<ReturnType<typeof claimFollowUps>>;
  readonly cell: RunCell;
  readonly activation: CommitOrdinal;
}

/** A failed handed-down call answers with its error and a script that
 *  returned text with that text; otherwise the turn's response rows supply
 *  its answer, including after a resume. */
const turnResponse = ({ handedDown, answer }: RunState): string => {
  if (handedDown?.status === 'error') return handedDown.error;
  return typeof handedDown?.value === 'string' ? handedDown.value : answer;
};

/** Why a run its rows never opened cannot be continued. */
const NOT_RESUMABLE_MESSAGE =
  'This run stopped before it recorded any state to resume from. Start a new run instead.';

/**
 * Why a resume of `runId` from `state` is rejected, or null when it is not:
 * a turn the next request replays (an assistant message, the pending
 * response's, or the continuation) was recorded on another protocol than
 * `bound` speaks now, so its provider evidence cannot be sent.
 */
const foreignProtocol = (
  runId: RunId,
  state: RunState,
  bound: Pick<BoundModel, 'backend' | 'origin'>,
): RunHistoryRefused | null => {
  const { protocol } = bound.origin;
  const foreign = (candidate: typeof protocol | undefined) =>
    candidate === protocol ? undefined : candidate;
  let recorded;
  for (const message of state.messages) {
    if (message.role !== 'assistant') continue;
    recorded = foreign(message.origin?.protocol);
    if (recorded !== undefined) break;
  }
  recorded ??= foreign(state.pendingResponse?.assistant.origin?.protocol);
  recorded ??= foreign(state.continuation?.origin.protocol);
  if (recorded === undefined) return null;
  return new RunHistoryRefused({
    reason: 'foreign-protocol',
    runId,
    detail: `its turns were recorded on ${recorded}, and its ${bound.backend} backend now binds ${bound.origin.protocol}`,
  });
};

/** What a run program returns. */
type RunExit = {
  readonly state: RunState;
  readonly outcome: RunOutcome;
};

/** What a turn returns: `failure` is the model call that failed it. */
type TurnExit = RunExit & { readonly failure?: ModelFailure };

/** What a turn of the loop reads from its run's context. */
type TurnServices = AgentRun | AgentRunServices | ModelAccess;

/** Why a run's opening fails: its rows refused or unreadable, its launch
 *  refused (an empty task, a skill it cannot activate), or what its first
 *  step reads (settings, plugin prompts, `AGENTS.md`, the attached media). */
type OpeningError =
  | CellError
  | Schema.SchemaError
  | LaunchRefused
  | PluginError
  | StateReadFailed
  | AgentsMdUnread
  | MediaReadError;

/** A failed read, write, plugin prompt or model call. */
export type LoopError = CellError | StateReadFailed | PluginError | CallFailure;

/**
 * The policy a committed text-only response runs: the terminal tool gets
 * one forced turn per turn, else the turn ends with its text. Each step is a
 * row (a resume finds it); `done` ends the turn.
 */
const afterTextResponse = Effect.fn('toolUse.afterTextResponse')(function* (
  cell: RunCell,
  at: RunState,
): Effect.fn.Return<
  { readonly state: RunState; readonly done: boolean },
  CellError,
  AgentRun | RunHistory
> {
  const { runId, config } = yield* AgentRun;
  if (
    config.outputSchema != null &&
    at.finalTool?.turn !== at.turn &&
    at.structured === null
  ) {
    const row = appendRow(
      runId,
      [
        {
          role: 'user',
          content: [{ kind: 'text', text: FINAL_TOOL_INSTRUCTION }],
        },
      ],
      { reason: 'final-tool' },
    );
    return { state: yield* cell.append([row]), done: false };
  }
  return { state: at, done: true };
});

/**
 * Open the run's cell and commit what opens it, as the run's fiber opens
 * the run. A resume commits its activation, in one batch, and is refused
 * when the rows hold nothing to continue from. A fresh run's registration
 * rides the cell's first append, its opening batch (its prompt and first
 * step, a fork's history, or a script's call), so the run exists with its
 * opening or not at all. The loop ({@link runToolUse}) then runs over what
 * this answered.
 */
export const openToolUse = Effect.fn('toolUse.open')(
  function* (): Effect.fn.Return<ToolUseOpening, OpeningError, TurnServices> {
    const run = yield* AgentRun;
    const { runId, logger } = run;
    const runHistory = yield* RunHistory;
    const followUps = yield* claimFollowUps(run);
    const { opening: entered } = run.entry;
    if (entered.kind === 'activate') {
      const activation = Effect.fn('activation')(function* (
        state: RunState | null,
      ) {
        if (state?.at == null)
          return yield* new LaunchRefused({ message: NOT_RESUMABLE_MESSAGE });
        const bound = yield* ScopedRef.get(run.model);
        const { accepted } = state;
        if (
          accepted !== null &&
          (bound.model.background === undefined ||
            !sameModelOrigin(accepted.origin, bound.origin) ||
            !sameModelOrigin(accepted.operation.origin, bound.origin))
        )
          return yield* new LaunchRefused({
            message: `This run has an accepted background response from ${accepted.origin.requestedModel}. Restore the original model and provider connection to resume it.`,
          });
        const refused = foreignProtocol(runId, state, bound);
        if (refused !== null) return yield* refused;
      });
      // A resume enters with its activation, with no alongside: its held
      // trace publishes once the activation commits.
      const cell = yield* run.entry.enter(() =>
        runHistory.open(runId, { activation }),
      );
      yield* Effect.logDebug(`Resuming run ${runId} from its history.`).pipe(
        withLogChannel('runLoop'),
      );
      return { cell, followUps, activation: cell.opened.activatedAt };
    }
    // A fresh run enters with its opening batch below; a stop lands before
    // or after.
    const cell = yield* Effect.uninterruptible(
      runHistory.open(runId, { registration: entered.rows }),
    );
    const roots = yield* SessionRoots;
    // A fresh run's transcript opens with the user's instruction, with the
    // kinds of the media its opening inserts (a conversation's; a fork's
    // history or a script's call inserts none).
    // A child's instruction is its parent's message, not the person's.
    const parent = run.entry.start.parent;
    const echo = (
      attachments: readonly MediaAttachmentKind[] = [],
      media?: readonly StoredMedia[],
    ) => {
      const text = getDisplayedInstruction(run.config);
      return text
        ? logUserMessage(logger, text, {
            from: parent
              ? { kind: 'run', runId: parent.id, uid: parent.uid }
              : { kind: 'user', source: run.config.messageSource },
            attachments,
            media,
          })
        : Effect.void;
    };
    const bound = yield* ScopedRef.get(run.model);
    // The state its first step opens on: what the opening batch records.
    const { modelId, backend } = bound;
    const opening: RunState = { ...(yield* cell.current), modelId, backend };
    // The user message an opening leads with: its prompt, and the system
    // text and skills it was rendered with.
    const activated = activatedSkills(run.config);
    const promptRow = (content: InputPart[], system?: string) =>
      appendRow(runId, [{ role: 'user', content }], {
        input: {
          ...(system !== undefined && { system }),
          ...(activated.length > 0 && { activated: [...activated] }),
        },
      });
    // A fork is born on the history it was cut from; a script's run and a
    // conversation on the prompt their first step renders, the preparation
    // interruptible inside the masked acquire. Either way its turn is ready.
    const { seed } = entered;
    if (seed !== undefined) yield* echo();
    const { lead, handed } =
      seed !== undefined
        ? { lead: seed.rows, handed: [] }
        : yield* Effect.interruptible(
            Effect.gen(function* () {
              // A script's run renders no prompt: what it runs is its call.
              const { script } = run;
              if (script !== null) {
                yield* echo();
                const step = yield* stepFor(run, opening, false);
                const content: InputPart[] = [
                  { kind: 'text', text: `Run the script "${script.title}".` },
                ];
                return {
                  lead: [promptRow(content), ...step.rows],
                  handed: [yield* handedDown(run, script)],
                };
              }
              // The first step renders the prompt over the tools it offers,
              // and stores its base text.
              const step = yield* stepFor(run, opening, false, (offered) =>
                buildOpeningSystemPrompt(run.config.system, {
                  cwd: run.env.cwd,
                  roots,
                  textOnly: bound.textOnly,
                  offered,
                }),
              );
              // The user's task is the user message.
              if (!run.config.instruction.trim())
                return yield* new LaunchRefused({
                  message: 'A conversation requires a non-empty task.',
                });
              const request = yield* openingRequest(run.config, roots);
              const content: InputPart[] = [];
              const media = yield* Effect.exit(
                run.config.mediaFiles.length
                  ? Effect.try({
                      try: () =>
                        // Relative to the directory the run works in, as
                        // its tools read its input files, with either
                        // separator.
                        run.config.mediaFiles.map((p) =>
                          sourceLocationUnder(
                            roots,
                            run.env.cwd === undefined
                              ? p
                              : path.resolve(run.env.cwd, normalizeFilePath(p)),
                          ),
                        ),
                      catch: (cause) =>
                        new LaunchRefused({
                          message: ensureError(cause).message,
                        }),
                    }).pipe(
                      Effect.flatMap((files) =>
                        mediaInputParts(files, bound, roots.config),
                      ),
                    )
                  : Effect.succeed({ parts: [], kinds: [], images: [] }),
              );
              if (Exit.isFailure(media)) {
                yield* echo();
                return yield* Effect.failCause(media.cause);
              }
              content.push(...media.value.parts, {
                kind: 'text',
                text: withMessageSource(
                  request,
                  parent ? undefined : run.config.messageSource,
                ),
              });
              content.push(...(yield* step.tools.hooks.opening(request)));
              const row = promptRow(content, step.baseDigest);
              const [message] = row.payload.messages;
              const previews = media.value.images.flatMap(({ index, name }) => {
                const part =
                  message?.role === 'user' ? message.content[index] : undefined;
                return part?.kind === 'image'
                  ? [{ name, mimeType: part.mimeType, digest: part.digest }]
                  : [];
              });
              yield* echo(media.value.kinds, previews);
              return {
                lead: [row, ...step.rows],
                handed: [],
              };
            }),
          );
    // The opening (registration, held trace), then the entry once it
    // finished: a stop lands before the opening or after both.
    const rows = [
      ...lead,
      configRow(runId, run.config, bound),
      positionRow(runId, opening, 'turn.ready'),
      ...handed,
    ];
    const state = yield* run.entry.enter((alongside) =>
      cell.append(rows, alongside),
    );
    if (run.onProgress) yield* run.onProgress('started');
    return { cell, followUps, activation: state.activatedAt };
  },
  // A bad plugin prompt prevented the launch. The caller can correct the
  // plugin and try again. There is no run to record a failure against.
  Effect.catchTag('PluginError', ({ message }) =>
    Effect.fail(new LaunchRefused({ message })),
  ),
);

export const runToolUse = Effect.fn('toolUse.run')(function* (
  opened: ToolUseOpening,
): Effect.fn.Return<RunReport, LoopError, TurnServices | ModelInvoker> {
  const run = yield* AgentRun;
  const invoker = yield* ModelInvoker;
  const { runId } = run;
  const isChild = () => run.entry.start.parent !== null;
  const views = yield* SessionViewAccess;
  const childrenRunning = Effect.map(
    views.latest,
    (view) => (runViewOf(view, runId)?.rollup.dispatched.running ?? 0) > 0,
  );

  // ---------------------------------------------------------------- state
  const { cell, followUps } = opened;

  /** A turn's exit, and a handed-down call's run's when it waits: a failed
   *  call's error fails it and is the reply (`turnResponse`). */
  const completeTurn = (at: RunState): RunExit => ({
    state: at,
    outcome:
      at.handedDown?.status === 'error'
        ? RUN_OUTCOME.FAILED
        : RUN_OUTCOME.COMPLETED,
  });

  // ------------------------------------------------------------ the turn
  // What the last turn's newest request used.
  let lastUsage: TokenUsageStats | null = null;
  // Whether a person wrote since the run last suggested what they may send
  // next. Each such message earns one request for suggestions: a turn that a
  // wake-up or a child's report starts adds none.
  let asked = run.entry.opening.kind === 'register';
  const isAsked = (batch: FollowUpBatch): boolean =>
    batch.kind === 'followUps' &&
    batch.followUps.some(({ content }) => content.from.kind === 'user');
  const noteAsked = (batch: FollowUpBatch): void => {
    asked ||= isAsked(batch);
  };
  const unsummarized = yield* Ref.make<Unsummarized | null>(null);
  const runTurn = Effect.fn('toolUse.turn')(function* (
    cell: RunCell,
  ): Effect.fn.Return<TurnExit, LoopError, TurnServices | ModelInvoker> {
    lastUsage = null;
    let state = yield* cell.current;
    // A turn begins at a finished boundary; a resumed one where its rows left.
    if (state.at === 'turn.ready') {
      state = yield* cell.append([
        positionRow(runId, { ...state, turn: state.turn + 1 }, 'turn.begin'),
      ]);
    }
    for (;;) {
      let request: InvokeRequest | AcceptedOperation;
      if (state.accepted !== null) {
        // Pin dispatch to the recorded offer. A new step could append a
        // changed prompt to the history the accepted request must replay.
        yield* dispatchTools(run, state);
        request = state.accepted;
      } else {
        // The step's one reading of the run's input: a row queued after it is
        // the next step's.
        const input = yield* followUps.reader.read;
        state = yield* applyPendingModelSwitch(cell, followUps.reader);
        if (state.pendingResponse !== null) {
          // Input queued meanwhile is delivered at the request that follows.
          state = yield* dispatchPendingResponse(
            cell,
            yield* dispatchTools(run, state),
          );
          // Ended here, before the next step applies a model switch asked.
          if (state.at === 'results.final') return completeTurn(state);
          continue;
        }
        // A resume that finds the delivery committed and the turn's end not.
        if (state.at === 'results.final') return completeTurn(state);
        // A committed text-only response whose policy has not run: the
        // response this turn just received, or one a resume finds.
        const last =
          state.at === 'response.ready' ? state.messages.at(-1) : undefined;
        if (last?.role === 'assistant') {
          const processed = yield* afterTextResponse(cell, state);
          state = processed.state;
          if (processed.done) return completeTurn(state);
          continue;
        }
        const bound = yield* ScopedRef.get(run.model);
        // A resumed request can still end in the user's unanswered input.
        // Include corrections before choosing skills and compacting. The
        // reader holds back messages deferred to the end of the turn.
        const queued = input.batch('request');
        if (queued !== null) {
          noteAsked(queued);
          state = yield* followUps.consume(cell, queued, { position: false });
        }
        // The step this request opens, its offered set recorded when changed.
        let step = yield* stepFor(run, state, false);
        if (step.rows.length > 0) state = yield* cell.append(step.rows);
        // One round: the replacements the agent asked for, then the
        // compaction the history may need or a `/compact` asks for, the
        // invocation.
        state = yield* agentEditsAtBoundary(cell, bound.config.contextWindow);
        state = yield* compactAtBoundary(
          cell,
          yield* followUps.reader.takeCompact,
          { system: step.system, tools: step.tools.sent },
          unsummarized,
        );
        // An edit dropped the context updates: a new step renders them.
        if (state.offeredContext === null) {
          step = yield* stepFor(run, state, false);
          state = yield* cell.append(step.rows);
        }
        // Append time after tool results and after any compaction. The prefix
        // stays unchanged and the next request always sees the latest clock.
        if (step.deadline !== undefined) {
          const now = yield* Clock.currentTimeMillis;
          state = yield* cell.append([
            appendRow(runId, [
              {
                role: 'system',
                text: `Persistent mode. Current time ${new Date(now).toISOString()}. This turn ends by ${new Date(step.deadline).toISOString()}.`,
              },
            ]),
          ]);
        }
        const toolChoice =
          state.finalTool?.owed === true &&
          state.finalTool.turn === state.turn &&
          run.config.outputSchema != null &&
          bound.forcedToolChoice
            ? { name: STRUCTURED_OUTPUT_TOOL_NAME }
            : undefined;
        request = { tools: step.tools.sent, toolChoice, system: step.system };
      }
      const outcome = yield* invoker.invoke(cell, request);
      state = outcome.state;
      if (outcome.kind === 'response') {
        lastUsage = outcome.usage;
        continue;
      }
      if (outcome.kind === 'failed') {
        const compacted = yield* compactAfterOverflow(cell, outcome.error);
        if (compacted !== null) {
          state = compacted;
          continue;
        }
      }
      return { state, outcome: RUN_OUTCOME.FAILED, failure: outcome.error };
    }
  });

  /** Whether a used-up plan's turn is sent again after the reset, as the
   *  setting stands now. */
  const resendsAtReset = Effect.gen(function* () {
    return yield* Settings.get(
      yield* SessionRoots,
      MODEL_RETRY_AT_RESET_SETTING,
    );
  });

  /** What the run's calls are sent on now ({@link FailedTurn.resendOn}). */
  const sentOn = Effect.map(
    ScopedRef.get(run.model),
    ({ modelId, route, account }) =>
      sha256([modelId, route.plan, account ?? null]),
  );

  /** The `waiting` a turn that ended on `failure` leaves. A task that goes
   *  on waiting for its person sends the turn again by itself once the plan
   *  that ran out resets, unless the setting says not to: the same plan pays,
   *  so nothing is decided for the person. A reset already past is no time to
   *  wait for, and would send the turn every minute. */
  const failedTurn = Effect.fn('toolUse.failedTurn')(function* (
    failure: ModelFailure,
    state: RunState,
  ) {
    const resetAt = usedUpPlanOf(failure)?.resetAt;
    if (
      resetAt === undefined ||
      resetAt <= (yield* Clock.currentTimeMillis) ||
      run.stopAfterCycle ||
      isChild() ||
      state.handedDown !== null ||
      !(yield* resendsAtReset)
    )
      return { failure };
    return {
      failure,
      resendAt: resetAt + RESET_MARGIN_MS,
      resendOn: yield* sentOn,
    };
  });

  // ------------------------------------------------------------- the loop
  const loopBody = Effect.fn('loopBody')(function* (cell: RunCell) {
    // Whether the turn before was a Stop hook's block, in this activation:
    // that turn's own Stop hooks run with `stop_hook_active`.
    let blocked = false;
    // Whether the run has just finished a turn, after which it may suggest
    // what to send next. A wait resumed or entered again suggests nothing.
    let answered = false;
    for (;;) {
      let state = yield* cell.current;
      const waiting = state.at === 'waiting';
      // Why the run could not bind its model again for the turn it starts.
      let unbound: ModelFailure | null = null;
      if (waiting) {
        if (state.handedDown !== null) return completeTurn(state);
        // A native child waits in this same run scope, just like its root:
        // its loop has already delivered the turn offered at the boundary.
        const input = yield* followUps.reader.read;
        const queued = input.pending;
        if (isChild() && state.failed !== null && !queued)
          return { state, outcome: RUN_OUTCOME.FAILED };
        // A turn waits for the reset of the plan its run is on. On another
        // model or account since, or with the setting turned off, only the
        // person sends it again.
        const failed = state.failed ?? undefined;
        const dropped =
          failed?.resendAt !== undefined &&
          (failed.resendOn !== (yield* sentOn) || !(yield* resendsAtReset));
        // An activation clears the step the view shows: a wait it found
        // idle is written again, unless the queued input starts a turn.
        if (!queued && (dropped || isResuming(state)))
          state = yield* cell.append([
            positionRow(
              runId,
              state,
              'waiting',
              dropped ? { failure: failed.failure } : failed,
            ),
          ]);
        // A root's wait opens a step, recorded like a request's; a
        // child's idle is its parent's.
        const step = isChild() ? null : yield* stepFor(run, state, true);
        if (step !== null && step.rows.length > 0)
          state = yield* cell.append(step.rows);
        // A one-shot run ends when it waits, unless a message queued for it
        // starts its cycle: a child resumed for its parent's message.
        if (run.stopAfterCycle && !queued) {
          return {
            state,
            outcome:
              state.failed === null
                ? RUN_OUTCOME.COMPLETED
                : RUN_OUTCOME.FAILED,
          };
        }
        // The host port stays attached: `/model`, `/compact` land here.
        const next = followUps.reader.next(input);
        // Work still running, or a note due later, goes on without the
        // person: the suggestions wait for the turn that ends it.
        const suggest =
          answered &&
          asked &&
          step !== null &&
          !queued &&
          input.nextDue === undefined &&
          !(yield* childrenRunning);
        answered = false;
        if (suggest) asked = false;
        // The suggestions are made beside the wait, and dropped unfinished
        // once anything ends it.
        const resendAt = state.failed?.resendAt;
        const batch = yield* Effect.raceAllFirst([
          next,
          ...(suggest
            ? [
                suggestFollowUps(
                  state,
                  { system: step.system, tools: step.tools.sent },
                  lastUsage,
                ).pipe(Effect.andThen(Effect.never)),
              ]
            : []),
          ...(resendAt === undefined
            ? []
            : [Effect.as(sleepUntil(resendAt), { kind: 'reset' } as const)]),
        ]);
        if (batch === null) {
          // The input ended under the waiting loop: a cancellation.
          return {
            state,
            outcome:
              state.failed === null
                ? RUN_OUTCOME.CANCELLED
                : RUN_OUTCOME.FAILED,
          };
        }
        // A switch asked of a waiting run is applied now, and it waits on.
        if (batch.kind === 'model') {
          yield* applyPendingModelSwitch(cell, followUps.reader);
          continue;
        }
        // The person who goes on after a failure may have changed what failed
        // it: a key, a sign-in, a plan. A plan's reset changes nothing.
        if (batch.kind === 'retry' || batch.kind === 'reset') {
          if (state.failed === null) continue;
          // Turned off during the wait: the loop drops the time and waits on.
          if (batch.kind === 'reset' && !(yield* resendsAtReset)) continue;
          if (batch.kind === 'retry') unbound = yield* rebindModel(run);
          yield* cell.append([positionRow(runId, state, 'turn.ready')]);
        } else {
          if (state.failed !== null && isAsked(batch))
            unbound = yield* rebindModel(run);
          noteAsked(batch);
          // The last selected note may have been cancelled before the write.
          if ((yield* followUps.consume(cell, batch)).at === 'waiting')
            continue;
        }
      }
      const turn: TurnExit =
        unbound === null
          ? yield* runTurn(cell)
          : {
              state: yield* cell.current,
              outcome: RUN_OUTCOME.FAILED,
              failure: unbound,
            };
      state = turn.state;
      // A retry asked while this turn ran was asked of the one before it.
      yield* followUps.reader.takeRetry;
      if (turn.outcome === RUN_OUTCOME.CANCELLED) {
        return { state, outcome: RUN_OUTCOME.CANCELLED };
      }
      // The turn boundary, in one batch: the steps, and a Stop hook's
      // block or input already queued.
      const reply = turnResponse(turn.state);
      const block: FollowUpBatch | null = yield* (yield* hooksOf(run)).stop(
        turn.outcome,
        reply,
        blocked,
      );
      blocked = block !== null;
      const goesOn =
        !run.stopAfterCycle && turn.outcome === RUN_OUTCOME.COMPLETED;
      const failed = turn.failure && (yield* failedTurn(turn.failure, state));
      const ending = [positionRow(runId, state, 'waiting', failed)];
      const next =
        block ?? (goesOn ? (yield* followUps.reader.read).batch('turn') : null);
      const pin =
        next !== null && !isChild() ? yield* stepFor(run, state, true) : null;
      if (next !== null) noteAsked(next);
      state =
        next === null
          ? yield* cell.append(ending)
          : yield* followUps.consume(cell, next, {
              rows: [...ending, ...(pin?.rows ?? [])],
            });
      if (turn.outcome === RUN_OUTCOME.COMPLETED && run.onProgress) {
        yield* run.onProgress(
          `progress: ${formatResultCount(state.toolCalls, 'tool call')}, ${formatResultCount(state.edited.length, 'file')} changed`,
        );
      }
      answered = next === null && goesOn;
      if (block !== null) continue;
      // A one-shot run ends with its completed turn; a handed-down call's
      // run ends when it waits, however its turn ended.
      if (run.stopAfterCycle && turn.outcome === RUN_OUTCOME.COMPLETED)
        return { state, outcome: turn.outcome };
    }
  });

  /** The run's report: what it answered and edited, and its failure. */
  const result = (outcome: RunOutcome, at: RunState): RunReport => ({
    outcome,
    output: {
      response: turnResponse(at),
      files: [...at.edited],
      // A script's return value, or the answer a schema asked for.
      ...(at.structured?.value !== undefined && {
        structured: at.structured.value,
      }),
    },
    ...(outcome === RUN_OUTCOME.FAILED &&
      at.failed !== null && {
        error: { kind: 'model' as const, failure: at.failed.failure },
      }),
  });

  const { outcome, state } = yield* loopBody(cell);
  return result(outcome, state);
});
