/**
 * Dispatch of one committed response's tool calls, from the run's state and
 * back into it, then their delivery. What it guarantees, by construction:
 * the calls run in their lanes (`callLanes`): contiguous parallel calls
 * concurrently under a small window, every other call a barrier that runs
 * alone and in order; a result that ends the turn skips the calls after
 * its group; one interrupt cancels the whole in-flight batch through the
 * fiber; and a call that fails the dispatch (a durable write the store
 * refused) halts it. Each call finishes from where its rows left it
 * (`toolCall`), and the delivering `append` commits the complete tool group
 * once, when every call of the response has its result.
 */
import { Effect, ScopedRef } from 'effect';

import { callRequests } from '@agent/runtime/requests';
import { SessionRoots } from '@platform/rootedFs';
import type { DispatchFacts, StoredMediaPart } from '@shared/schemas';
import type { StoredBlobs } from '@shared/session/database';
import { SessionLog, type RunCell } from '@shared/session/runHistory';
import { type RunState } from '@shared/session/runState';
import {
  callResultOf,
  deliveryEndsTurn,
  endsTurn,
  type ToolCallResult,
} from '@shared/session/inFlight';
import { formatToolResultAsText } from '@tools/core/toolResultText';
import { getBasename } from '@utils/core/pathBasics';

import { AgentRun } from '../run/AgentRun';
import { storedMediaParts } from '../run/mediaInput';
import {
  type InputPart,
  PROTOCOL_API_NAMES,
  takesToolResultAudio,
} from '@texra-ai/llm';
import {
  localCallsOf,
  parseCallArguments,
  SKIPPED_AFTER_END_TURN,
  SKIPPED_NOT_STARTED,
  SKIPPED_OUTCOME_UNKNOWN,
} from '../run/tools';
import { callLanes, MAX_PARALLEL_TOOL_CALLS } from './callLanes';
import { openScript } from './scriptCalls';
import {
  type CallAttempt,
  finishedCall,
  endScriptCalls,
  runCall,
  skipCall,
  statusOf,
} from './toolCall';
import { appendRow } from './rows';
import type { AgentRunServices } from '../runRegistry';
import type { StepTools } from './step';
import type { InvokeError } from '../ModelInvoker';

/** How long delivery waits on the provider to take the uploads, an
 *  optimisation for later rounds; the bytes are delivered either way. */
const UPLOAD_DEADLINE = '5 seconds';

/** The model-visible content of one call's result: text, then the media
 *  the binding takes, each with its attachment's path. The run history
 *  keeps the bytes; whether a later request sends them or a file id is the
 *  bound model's upload cache's decision. The text ends with the
 *  attachments listed by path and type; one whose bytes were never captured
 *  (which its row records) or that the binding does not take reaches the
 *  model as that mention alone, which says why. It names no tool to open
 *  them: which one does is the offering step's fact. */
const resultContent = Effect.fn('toolUse.resultContent')(function* (
  recorded: Pick<ToolCallResult, 'result' | 'attachments'>,
  bytes: StoredBlobs,
  bound: Parameters<typeof storedMediaParts>[2],
) {
  const media: {
    readonly path: string;
    readonly parts: readonly (InputPart | StoredMediaPart)[];
  }[] = [];
  const mentions: string[] = [];
  for (const { path, mimeType, content } of recorded.attachments) {
    const mention = `- ${path} (${mimeType})`;
    if (content.kind !== 'stored') {
      mentions.push(
        `${mention}: its bytes were not captured (${content.reason})`,
      );
      continue;
    }
    const sent = yield* storedMediaParts(
      { name: getBasename(path) || path, mimeType, digest: content.digest },
      bytes(content.digest),
      bound,
    );
    if ('notSent' in sent) {
      mentions.push(`${mention}: not sent, ${sent.notSent}`);
      continue;
    }
    if (
      !takesToolResultAudio(bound.origin.protocol) &&
      sent.parts.some((part) => part.kind === 'audio')
    ) {
      mentions.push(
        `${mention}: not sent, the ${PROTOCOL_API_NAMES[bound.origin.protocol]} carries no audio in a tool result`,
      );
      continue;
    }
    media.push({ path, parts: sent.parts });
    mentions.push(mention);
  }
  const text = formatToolResultAsText(
    recorded.result,
    mentions.length > 0
      ? `Attachments available:\n${mentions.join('\n')}`
      : undefined,
  );
  return { text: { kind: 'text', text } satisfies InputPart, media };
});

/** Delivery: the paid turn enters history once, with the complete tool
 *  group, each result as the model reads it. */
const deliver = Effect.fn('toolUse.deliver')(function* ({
  run,
  cell,
  step,
  responseId,
}: Pick<CallAttempt, 'run' | 'cell' | 'step' | 'responseId'>) {
  const { runId, logger } = run;
  const latestState = yield* cell.current;
  const latestPending = latestState.pendingResponse;
  if (latestPending === null || latestPending.responseId !== responseId)
    return yield* Effect.die(
      new Error('The pending response changed during dispatch.'),
    );
  const endTurn = deliveryEndsTurn(latestState, latestPending);
  const bound = yield* ScopedRef.get(run.model);
  const recordedResults = latestPending.calls.map((fact) => {
    const recorded = callResultOf(latestPending, fact.callId);
    if (recorded === null)
      throw new Error(`Call ${fact.callId} has no result at delivery.`);
    return { fact, recorded };
  });
  // The captured attachments' bytes, held by address: read once, for the
  // checks that ask them and the documents' uploads.
  const bytes = yield* (yield* SessionLog).blobs(
    recordedResults.flatMap(({ recorded }) =>
      recorded.attachments.flatMap(({ content }) =>
        content.kind === 'stored' ? [content.digest] : [],
      ),
    ),
  );
  const documents: { readonly path: string; readonly part: StoredMediaPart }[] =
    [];
  const results = yield* Effect.forEach(
    recordedResults,
    Effect.fnUntraced(function* ({ fact, recorded }, ordinal) {
      const content = yield* resultContent(recorded, bytes, bound);
      // A batch that ends the turn keeps its documents local.
      if (!endTurn)
        for (const { path, parts } of content.media)
          for (const part of parts)
            if (part.kind === 'document' && 'digest' in part)
              documents.push({ path, part });
      return {
        callOrdinal: ordinal,
        status:
          recorded.result.status === 'executed'
            ? ('success' as const)
            : ('error' as const),
        content: [
          content.text,
          ...content.media.flatMap(({ parts }) => parts),
          // What the call's hooks add, after its result.
          ...step.hooks.callText(responseId, fact.callId),
        ],
      };
    }),
  );
  // Offer each delivered document to the binding's upload cache, so requests
  // replaying this history can send a file id instead of the bytes: under the
  // parallel-call bound and one deadline that warns with the unfinished paths.
  // Ids uploaded on a binding a model switch then replaces are never
  // sent: the new binding's cache starts empty and sends the bytes.
  const uploadFile =
    documents.length === 0 ? undefined : bound.model.uploadFile;
  if (uploadFile !== undefined) {
    // Finished uploads leave the set; the aggregate deadline names the rest.
    const pendingUploads = new Set(documents.map(({ path }) => path));
    yield* Effect.forEach(
      documents,
      ({ path, part }) =>
        uploadFile({
          mimeType: part.mimeType,
          filename: getBasename(path) || 'attachment',
          base64: bytes(part.digest),
        }).pipe(
          Effect.catchTag('ModelError', (error) =>
            Effect.sync(() =>
              logger.warn(
                `Sending "${path}" as bytes: the provider did not accept it as an upload (${error.message}).`,
              ),
            ),
          ),
          Effect.tap(Effect.sync(() => pendingUploads.delete(path))),
        ),
      { concurrency: MAX_PARALLEL_TOOL_CALLS, discard: true },
    ).pipe(
      // The dispatch runs in the loop's uninterruptible handoff; the deadline
      // bounds the uploads only if it can interrupt them, so say so here.
      Effect.interruptible,
      Effect.timeoutOrElse({
        duration: UPLOAD_DEADLINE,
        orElse: () =>
          Effect.sync(() =>
            logger.warn(
              `Sending ${[...pendingUploads].map((path) => `"${path}"`).join(', ')} as bytes: their uploads did not finish within ${UPLOAD_DEADLINE} in all.`,
            ),
          ),
      }),
    );
  }
  return yield* cell.append([
    appendRow(runId, [{ role: 'tool', results }], {
      sourceResponse: responseId,
    }),
  ]);
});

/** Dispatch the pending response's unfinished calls under `step`'s tools,
 *  then deliver. */
export const dispatchPendingResponse = Effect.fn('toolUse.dispatch')(function* (
  cell: RunCell,
  step: StepTools,
): Effect.fn.Return<RunState, InvokeError, AgentRun | AgentRunServices> {
  const run = yield* AgentRun;
  const initial = yield* cell.current;
  const pending = initial.pendingResponse;
  if (pending === null) return initial;
  const { responseId, calls } = pending;
  const { parent } = run.entry.start;
  const response = {
    run,
    cell,
    step,
    responseId,
    toolContext: {
      runId: run.runId,
      runScope: run.scope,
      // A background child ends each cycle but resumes on a reply.
      // An awaited child returns its result directly and has no later turn.
      canReceiveReplies:
        !run.stopAfterCycle ||
        (parent !== null && parent.call?.awaited !== true),
      env: {
        roots: yield* SessionRoots,
        workingDirectory: run.workingDirectory,
        cwd: run.cwd,
      },
      requests: yield* callRequests(run.runId),
    },
  };
  // The response was pending when the cell opened and has a model to
  // report to: a call nothing of which ran is reported, not run.
  const recovered =
    cell.opened.pendingResponse?.responseId === responseId &&
    pending.assistant.origin !== null;
  const inputOf = new Map(
    localCallsOf(pending.assistant.content).map((call) => [
      call.callId,
      parseCallArguments(call.argumentsText),
    ]),
  );
  /** Finish one call from where its rows left it, after the `follows`
   *  calls before it: a finished call keeps its result; one after a group
   *  that ended the turn, and one unstarted in a recovered response (an
   *  approval it waited on lives in memory, so the model asks again), are
   *  skipped, closing their cards; any other runs. */
  const finishCall = Effect.fn('toolUse.finishCall')(function* (
    fact: DispatchFacts,
    follows: number,
  ) {
    const input = inputOf.get(fact.callId);
    const call = { ...response, fact, input, stage: null };
    const state = yield* cell.current;
    const status = statusOf(call, state);
    if (status.kind === 'finished') return;
    if (
      calls
        .slice(0, follows)
        .some(({ callId }) => endsTurn(finishedCall(call, state, callId)))
    )
      return yield* skipCall(call, SKIPPED_AFTER_END_TURN);
    // Started: it may have run, so it is not run again (outcome unknown,
    // as in Codex and opencode). A script cut short ends its calls with it.
    if (status.kind === 'started') {
      yield* endScriptCalls(call);
      return yield* skipCall(call, SKIPPED_OUTCOME_UNKNOWN);
    }
    if (recovered) return yield* skipCall(call, SKIPPED_NOT_STARTED);
    yield* runCall(call, {
      script: null,
      scriptCalls: (source) => openScript(call, source),
    });
  });
  // Every call in its lane at once; a response's call of an `own` tool is
  // a barrier.
  const lanes = yield* callLanes;
  yield* Effect.forEach(
    calls,
    (fact, seq) =>
      lanes.run(
        seq,
        fact.lane === 'parallel' ? 'parallel' : 'barrier',
        (follows) => finishCall(fact, follows),
      ),
    { concurrency: 'unbounded', discard: true },
  );
  return yield* deliver(response);
});
