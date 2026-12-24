/**
 * The door a `script` call's guest issues calls through (`ScriptDoor`):
 * each call on its own fiber of the door, in its lane (`callLanes`), its
 * card under the script's own card. A script's calls are always new: a
 * script whose body started never runs again (a resume ends it as outcome
 * unknown), so none of them has rows before the guest issues it.
 */
import { Context, Deferred, Effect, Exit, Fiber, FiberMap, Ref } from 'effect';

import type { ScriptOp } from '@agent/codeSandbox/codeSandbox';
import type {
  ScriptDoor,
  ScriptScope,
  ScriptSource,
} from '@agent/runtime/RunCall';
import {
  toJsonValue,
  type DispatchFacts,
  type ScriptCallPayload,
  type ToolResultPayload,
  scriptCallId,
} from '@shared/schemas';

import { callLanes } from './callLanes';
import {
  type CallAttempt,
  commitResult,
  endScriptCalls,
  finishedCall,
  issuedBy,
  runCall,
} from './toolCall';
import type { AgentRunServices } from '../runRegistry';

/** Open the door of the `script` call `script`, which runs `source`, in the
 *  scope that owns its calls' fibers: on any exit of it but an interrupt,
 *  one finalizer ends the calls still without a result. */
export const openScript = Effect.fn('toolUse.scriptDoor')(function* (
  script: CallAttempt<DispatchFacts>,
  source: ScriptSource,
) {
  const { cell, step, fact } = script;
  const lanes = yield* callLanes;
  yield* Effect.addFinalizer((exit) =>
    Exit.hasInterrupts(exit)
      ? Effect.void
      : endScriptCalls(script).pipe(Effect.orDie),
  );
  // Made after that finalizer, so it closes first: no call the guest
  // issued still runs when the finalizer reads what it left.
  const fork = yield* FiberMap.makeRuntime<AgentRunServices, string>();

  // What the script's calls share while it runs (`ScriptScope.shared`).
  const values = yield* Ref.make(Context.empty());
  const shared = Effect.fnUntraced(function* <A, E, R>(
    key: Context.Key<unknown, Deferred.Deferred<A, E>>,
    make: Effect.Effect<A, E, R>,
  ) {
    const own = yield* Deferred.make<A, E>();
    const value = yield* Ref.modify(values, (held) => {
      const first = Context.getOrUndefined(held, key);
      return first ? [first, held] : [own, Context.add(held, key, own)];
    });
    if (value === own) yield* Deferred.into(make, own);
    return yield* Deferred.await(value);
  });
  const scope: ScriptScope = {
    ...source,
    callId: fact.callId,
    calls: Effect.map(cell.current, (state) =>
      issuedBy(state, fact.callId)
        .map(({ call }) => call)
        .toSorted((a, b) => a.seq - b.seq)
        .map(({ toolName, input }) => ({ toolName, input })),
    ),
    shared,
  };

  /** Finishes `op`: by `answer`, one of the script's host functions,
   *  recorded with no card (its `script.call` names none); else by running
   *  its tool. */
  const answerScriptCall = Effect.fn('toolUse.scriptCall')(function* (
    op: ScriptOp,
    answer?: () => ToolResultPayload['result'],
  ) {
    const callId = scriptCallId(fact.callId, op.seq);
    const input = toJsonValue(op.input);
    const issued = {
      scriptCallId: fact.callId,
      seq: op.seq,
      callId,
      toolName: op.name,
      input,
      section: op.section,
    } satisfies Omit<ScriptCallPayload, 'logId'>;
    const call = { ...script, input, stage: fact.logId };
    if (answer !== undefined) {
      // Reads the pinned catalog only and runs no tool: no lane, one commit.
      yield* lanes.pass(op.seq);
      yield* commitResult(
        { ...call, fact: { ...issued, logId: null } },
        { result: answer(), attachments: [] },
      );
    } else {
      const card = { ...call, fact: { ...issued, logId: crypto.randomUUID() } };
      yield* lanes.run(
        op.seq,
        step.registry.get(op.name)?.tool.lane ?? 'barrier',
        () => runCall(card, { script: scope, scriptCalls: null }),
      );
    }
    const finished = finishedCall(script, yield* cell.current, callId);
    if (finished === null)
      return yield* Effect.die(
        new Error(`Script call ${callId} has no result after its run.`),
      );
    return { result: finished.result, attachments: finished.attachments };
  });
  return {
    catalog: [...step.registry.values()]
      .filter(({ offer }) => offer.name !== fact.toolName)
      .map(({ declaration, offer, tool }) => ({
        // As the step declared it: a tool may describe itself per step.
        definition: {
          ...tool.definition,
          description: declaration.description,
        },
        plugin: offer.plugin,
        ...(tool.scriptGlobal !== undefined && {
          positional: tool.scriptGlobal.positional,
        }),
      })),
    modules: step.modules,
    // On its own fiber of the door's map; an await the sandbox stops stops it.
    call: (op: ScriptOp, answer?: () => ToolResultPayload['result']) =>
      Effect.suspend(() => {
        const fiber = fork(
          scriptCallId(fact.callId, op.seq),
          answerScriptCall(op, answer),
        );
        return Effect.onInterrupt(Fiber.join(fiber), () =>
          Fiber.interrupt(fiber),
        );
      }),
  } satisfies ScriptDoor;
});
