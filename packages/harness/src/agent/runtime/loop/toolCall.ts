/**
 * One tool call's rows, whichever issued it: the response, or a guest of
 * one of its `script` calls. A call's rows are its only facts, each written
 * once: the `script.call` that issues a script's call commits with the
 * call's first row, under the script's own card (the script's stage, which
 * the transcript projects from those cards); `tool.intent`, naming the call
 * alone, as the body starts, after the PreToolUse hooks, the guard and its
 * approval, whose request waits in memory and writes nothing; and
 * `tool.result`. The row that issued a call (the response, or its
 * `script.call`) is the call's card opening as well, and its result the
 * card's close: a display read shows them so. An ordinary tool failure
 * becomes a model-visible error result; a durable write failure fails the
 * call, so an unfinished call is never recorded as done.
 */
import { Cause, type Context, Effect, Exit, Result, Schema } from 'effect';

import { ChildRuns, childRuns } from '@agent/runtime/ToolServices';
import { ToolContext } from '@tools/core/ToolTypes';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { RunCall, type RunCallShape } from '@agent/runtime/RunCall';
import { SessionRoots } from '@platform/rootedFs';
import {
  FinishedToolResultSchema,
  ToolResultSchema,
  type DispatchFacts,
  type ScriptCallPayload,
  type ToolResult,
} from '@shared/schemas';
import type { DraftBlob } from '@shared/session/historyTurns';
import { readCause } from '@agent/runtime/causeReading';
import { SessionLog, type RunCell } from '@shared/session/runHistory';
import { consumedRow } from '@shared/session/runFacts';
import { type RunHistoryDraft, type RunState } from '@shared/session/runState';
import {
  callResultOf,
  pendingCallOf,
  type ToolCallResult,
  type CallStatus,
} from '@shared/session/inFlight';
import { errorResult, failedCall, logCrash } from '@tools/core/result';
import { checkOwnFacts, factRows } from '@tools/plugins';
import type { Alongside } from '@shared/session/sessionEvents';
import { ToolRegistry } from '@tools/toolTable';
import { toErrorMessage } from '@utils/errors/errorMessage';

import type { AgentRunShape } from '../run/AgentRun';
import { captureAttachments } from '../run/mediaInput';
import { skippedByScriptEnd } from '../run/tools';
import {
  callRequests,
  guardedToolCall,
  readCallInput,
  type CallInput,
} from './toolGuard';
import type { AgentRunServices } from '../runRegistry';
import type { StepTools } from './step';
import type { InvokeError } from '../ModelInvoker';

/** How much of a running tool's output streams to its card as transient
 *  text; the result carries the bounded capture whatever streamed. */
const STREAMED_OUTPUT_MAX = 50_000;

/** One attempt at one call: the response it belongs to, as the loop
 *  dispatched it (the run, its cell, the step, the session's services its
 *  requests and child doors run over), and the call's facts, input and
 *  stage (the script's own card a script's call opens under; else null). */
export interface CallAttempt<
  Fact extends DispatchFacts | ScriptCallPayload =
    | DispatchFacts
    | ScriptCallPayload,
> {
  readonly run: AgentRunShape;
  readonly cell: RunCell;
  readonly step: StepTools;
  readonly responseId: string;
  readonly session: Context.Context<SessionServices>;
  readonly fact: Fact;
  readonly input: unknown;
  readonly stage: string | null;
}

/** A call that has a card: every call but a script's host function's,
 *  which answers from the catalog. */
type CardCall = CallAttempt<
  DispatchFacts | (ScriptCallPayload & { readonly logId: string })
>;

/** The `script.call` a call carries, or null for a response's own. */
const scriptOf = (fact: CallAttempt['fact']): ScriptCallPayload | null =>
  'scriptCallId' in fact ? fact : null;

/** The record of `call` under its response, if the rows hold one. */
const recordOf = (call: CallAttempt, state: RunState) =>
  state.pendingResponse?.responseId === call.responseId
    ? pendingCallOf(state.pendingResponse, call.fact.callId)
    : undefined;

/** Where the rows left `call`: issued, started or finished. */
export const statusOf = (call: CallAttempt, state: RunState): CallStatus =>
  recordOf(call, state)?.status ?? { kind: 'issued' };

/** The result of `callId`, under `call`'s response, the rows committed, or
 *  null. */
export const finishedCall = (
  call: Pick<CallAttempt, 'responseId'>,
  state: RunState,
  callId: string,
) =>
  state.pendingResponse?.responseId === call.responseId
    ? callResultOf(state.pendingResponse, callId)
    : null;

/** The calls the `script` call `scriptCallId` issued, as rows record them. */
export const issuedBy = (state: RunState, scriptCallId: string) => {
  const calls = [];
  for (const [, { script, status }] of state.pendingResponse?.records ?? [])
    if (script?.payload.scriptCallId === scriptCallId)
      calls.push({ call: script.payload, commit: script.commit, status });
  return calls;
};

/** The stage a call's card rows open under: a script's call's, the
 *  script's own card; none for a response's call. */
const stagedOf = ({ stage }: CallAttempt) =>
  stage === null ? {} : { stageId: stage };

/** Commit rows of the call, its `script.call` first while the run holds no
 *  record of it: a script's call exists from its first row, which opens its
 *  card under the script's stage. Concurrent results of one group commit
 *  one at a time. */
const commit = (
  call: CallAttempt,
  rows: readonly RunHistoryDraft[],
  alongside?: Alongside,
) =>
  call.cell.append((state) => {
    const script = scriptOf(call.fact);
    return script !== null && recordOf(call, state) === undefined
      ? [
          {
            type: 'script.call',
            aggregateId: call.run.runId,
            ...stagedOf(call),
            payload: script,
          },
          ...rows,
        ]
      : rows;
  }, alongside);

/** The call's result row, which closes the card the row that issued it
 *  opened (none for a script's host function); `blobs` are the bytes it
 *  links. */
const resultRow = (
  call: CallAttempt,
  result: ToolCallResult,
  blobs: readonly DraftBlob[] = [],
): RunHistoryDraft => ({
  type: 'tool.result',
  aggregateId: call.run.runId,
  ...(call.fact.logId !== null && stagedOf(call)),
  payload: {
    responseId: call.responseId,
    callId: call.fact.callId,
    logId: call.fact.logId,
    ...result,
  },
  ...(blobs.length > 0 && { blobs }),
});

/** Commit a result no body returned (a script's host function's answer, a
 *  skip). */
export const commitResult = (call: CallAttempt, result: ToolCallResult) =>
  commit(call, [resultRow(call, result)]);

/** Finish a call that has no result as skipped for `reason`. */
export const skipCall = (call: CallAttempt, reason: string) =>
  commitResult(call, {
    skipped: true,
    result: { status: 'error', error: reason },
    attachments: [],
  });

/**
 * Run one call under `place`: the script that issued it, or the door a
 * `script` call issues its own through. Its step's PreToolUse hooks, the
 * guard and the body; a throwing tool is an error result; interruption
 * leaves none.
 */
export const runCall = Effect.fn('toolUse.runCall')(function* (
  call: CardCall,
  place: Pick<RunCallShape, 'script' | 'scriptCalls'>,
): Effect.fn.Return<void, InvokeError, AgentRunServices> {
  const { run, cell, step, responseId, session, fact, input } = call;
  const { runId } = run;
  const log = yield* SessionLog;
  const roots = yield* SessionRoots;
  const script = scriptOf(fact);
  // The input read once by its tool's schema: what the hooks, the guard
  // and the body read of it.
  const registered = step.registry.get(fact.toolName);
  const issued: CallInput = registered
    ? readCallInput(registered.tool.definition, input)
    : { raw: input, decoded: Exit.succeed(input) };
  // A tool the step offers but did not send (a script's own function, or any
  // tool beside `script`) is reached from inside a script alone: a
  // response's call to it has no body.
  const unsent = script === null && registered?.offer.sent === false;
  const tool = unsent ? undefined : registered?.tool;
  // What the tool prints once its body starts is transient text on its
  // card, capped, never a row, refused once the call returned.
  let accepting = false;
  let streamed = 0;
  const onToolOutput = (chunk: string): void => {
    const text = accepting
      ? chunk.slice(0, STREAMED_OUTPUT_MAX - streamed)
      : '';
    if (text.length === 0) return;
    streamed += text.length;
    const { logId: id } = fact;
    log.publish(runId, { type: 'stream.chunk', id, text });
  };
  const requests = callRequests(runId, session);
  // Its step's PreToolUse hooks, run before the chain decides.
  const pre =
    tool &&
    (yield* step.hooks.preToolUse(
      fact,
      responseId,
      Exit.isSuccess(issued.decoded) ? issued.decoded.value : input,
    ));
  let result: ToolResult;
  if (!tool || !pre) {
    result = {
      status: 'error',
      error: unsent
        ? `tool_unavailable: "${fact.toolName}" is not a direct call in this run; call it from a script as tools.${fact.toolName}(...).`
        : `tool_unavailable: the tool "${fact.toolName}" is not available in this run. Continue with the tools you were offered.`,
    };
  } else {
    // From here the call may have run: its intent commits now.
    const bodyStarts = Effect.fn('bodyStarts')(function* () {
      yield* commit(call, [
        {
          type: 'tool.intent',
          aggregateId: runId,
          payload: {
            origin:
              script === null
                ? { kind: 'response', responseId }
                : { kind: 'script', scriptCallId: script.scriptCallId },
            callId: fact.callId,
          },
        },
      ]);
      accepting = true;
      yield* pre.bodyStarts;
    });
    // This call's place in its run, and the child door over exactly it.
    const placed: RunCallShape = {
      run,
      responseId,
      logId: fact.logId,
      state: cell.current,
      ...place,
    };
    // The chain first, under the step's roots and plugin services: a call
    // it stops ends with an error result before the body runs.
    const invoked = yield* Effect.exit(
      Effect.scoped(
        guardedToolCall(tool, issued, pre, bodyStarts).pipe(
          Effect.provideService(ToolContext, {
            callId: fact.callId,
            env: {
              roots,
              workingDirectory: run.workingDirectory,
              cwd: run.cwd,
              run: placed.run,
            },
            requests,
            emit: onToolOutput,
          }),
          Effect.provideService(ChildRuns, childRuns(placed, session)),
          Effect.provideService(RunCall, placed),
          Effect.provide(step.services),
        ),
      ),
    );
    accepting = false;
    if (Exit.isSuccess(invoked)) {
      result = invoked.value;
    } else {
      const failed = readCause(runId, invoked.cause);
      if (failed.kind === 'interrupted')
        // Keep a finalizer failure from the cancelled write beside the
        // interrupt.
        return yield* Effect.failCause(
          Cause.fromReasons<never>(
            invoked.cause.reasons.map((reason) =>
              Cause.isFailReason(reason)
                ? Cause.makeDieReason(reason.error)
                : reason,
            ),
          ),
        );
      if (failed.kind === 'refused') return yield* failed.rejection;
      if (failed.kind === 'defect') {
        const plugin = registered?.offer.plugin;
        yield* logCrash(
          `${fact.toolName}${plugin === undefined ? '' : ` of plugin ${plugin}`}`,
          failed.defect,
        );
      }
      // The one writer of a failed call's text, whichever tool it was.
      result = failedCall(
        `${fact.toolName}: `,
        failed.kind === 'error' ? failed.error : failed.defect,
      );
    }
  }
  // The result decoded once, at the tool boundary: one the schema refuses,
  // or a fact its tool may not state (a tool no loaded plugin offers states
  // none), becomes an error result the model can read.
  const pluginId = registered?.offer.plugin;
  const plugin =
    pluginId === undefined
      ? undefined
      : (yield* ToolRegistry).entries.get(pluginId);
  const checked = Result.try({
    try: () => {
      const decoded = Schema.decodeUnknownSync(ToolResultSchema)(result);
      if (decoded.status === 'executed')
        checkOwnFacts(fact.toolName, plugin, decoded.facts ?? []);
      return decoded;
    },
    catch: toErrorMessage,
  });
  const valid = Result.isSuccess(checked)
    ? checked.success
    : errorResult(
        `${fact.toolName}: Tool returned an invalid result (${checked.failure})`,
      );
  const executedResult = valid.status === 'executed' ? valid : undefined;
  const { attachments, blobs } = captureAttachments(
    executedResult?.files ?? [],
  );
  // As the run history stores it: `consumedFollowUps` (own rows) and
  // `facts` dropped, `files` without their bytes.
  const stored = Schema.decodeUnknownSync(FinishedToolResultSchema)(valid);
  // An executed call's PostToolUse hooks read the stored result; the
  // follow-ups its result answers and its facts about the run commit too.
  if (pre) yield* pre.after(stored);
  const answered = executedResult?.consumedFollowUps ?? [];
  yield* commit(
    call,
    [
      resultRow(call, { result: stored, attachments }, blobs),
      ...answered.map((id) => consumedRow(runId, id, 'answered')),
    ],
    Effect.succeed(factRows(executedResult?.facts ?? [], runId)),
  );
});

/**
 * Finish as skipped every call the `script` call `script` issued that has
 * no result: the script ended first, by its own end, or cut short by a
 * process that exited and ended as outcome unknown at the resume. A
 * request one was waiting on went with its fiber.
 */
export const endScriptCalls = Effect.fn('toolUse.endScriptCalls')(function* (
  script: CallAttempt<DispatchFacts>,
) {
  const state = yield* script.cell.current;
  // Close in commit order, independent of the order of the map's keys.
  const unfinished = issuedBy(state, script.fact.callId)
    .filter(({ status }) => status.kind !== 'finished')
    .toSorted((a, b) => a.commit - b.commit);
  for (const { call: fact, status } of unfinished)
    yield* skipCall(
      { ...script, fact, input: fact.input, stage: script.fact.logId },
      skippedByScriptEnd(status.kind === 'started'),
    );
});
