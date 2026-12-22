/**
 * The loops' row constructors: every run history draft a loop appends, built
 * from the applied `RunState` and nothing else. A `run.position` is the one
 * record of where the loop stands. An `append` carries what its messages change
 * about the run's input. Every fact a row already carries (the pending
 * response, its intents, the invocation's attempts
 * and failures) is applied from that row and never restated here.
 */

import { Effect, ScopedRef } from 'effect';

import {
  type FailedTurn,
  type PositionAt,
  type RunId,
  type RunInput,
  SCRIPT_CALL_ID,
  SCRIPT_TOOL_NAME,
} from '@shared/schemas';
import type { ModelMessagePayload } from '@shared/session/historyTurns';
import type { RunHistoryDraft, RunState } from '@shared/session/runState';
import { dispatchFact } from '../run/tools';
import { addressedMessages, type AppendedMessage } from '../providerMessages';

import type { AgentRunShape } from '../run/AgentRun';

/** Where the loop stands; a run's first one opens it. A `waiting` carries
 *  the failed model call its turn ended on (`failed`); how a run ended is
 *  its `run.end` row's. */
export function positionRow(
  runId: RunId,
  state: Pick<RunState, 'turn'>,
  at: PositionAt,
  failed?: FailedTurn,
): RunHistoryDraft {
  return {
    type: 'run.position',
    aggregateId: runId,
    payload: { at, turn: state.turn, failed },
  };
}

/** Messages appended to the run's history: `input` is what they change
 *  about what the run answers, `reason` names a message the loop wrote
 *  itself (`model.message` `append`). */
export function appendRow(
  runId: RunId,
  messages: readonly AppendedMessage[],
  options: {
    readonly sourceResponse?: string | null;
    readonly input?: RunInput;
    readonly reason?: Extract<
      ModelMessagePayload,
      { kind: 'append' }
    >['reason'];
  } = {},
) {
  const { sourceResponse = null, input, reason } = options;
  // Media bytes go to the blob table with the row; the row keeps addresses.
  const addressed = addressedMessages(messages);
  return {
    type: 'model.message',
    aggregateId: runId,
    payload: {
      kind: 'append',
      messages: addressed.messages,
      sourceResponse,
      ...(input !== undefined && Object.keys(input).length > 0 && { input }),
      ...(reason !== undefined && { reason }),
    },
    ...(addressed.blobs.length > 0 && { blobs: addressed.blobs }),
  } satisfies RunHistoryDraft;
}

/**
 * The row of a script's run's one call (`AgentConfig.script`): the call the
 * application handed it, which no model produced, so it records no attempt,
 * origin or usage. It stands as the pending response the loop dispatches.
 * Committed once, in the run's opening batch.
 */
export const handedDown = Effect.fn('rows.handedDown')(function* (
  run: Pick<AgentRunShape, 'steps' | 'runId'>,
  call: NonNullable<AgentRunShape['script']>,
) {
  const { runId } = run;
  const argumentsText = JSON.stringify({
    code: call.code,
    title: call.title,
    ...(call.inputs !== undefined && { inputs: call.inputs }),
    ...(call.timeoutMs !== undefined && { timeoutMs: call.timeoutMs }),
  });
  const facts = {
    callId: SCRIPT_CALL_ID,
    toolName: SCRIPT_TOOL_NAME,
    ...dispatchFact(
      SCRIPT_TOOL_NAME,
      (yield* ScopedRef.get(run.steps))?.tools.registry,
    ),
  };
  return {
    type: 'model.message',
    aggregateId: runId,
    payload: {
      kind: 'handed-down',
      responseId: crypto.randomUUID(),
      call: facts,
      argumentsText,
    },
  } satisfies RunHistoryDraft;
});
