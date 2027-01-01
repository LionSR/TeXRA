/** Explicit call capabilities over the calling fiber's process services. */
import {
  Context,
  Effect,
  Exit,
  Layer,
  Schema,
  ScopedRef,
  Semaphore,
} from 'effect';

import { readCallInput } from '@agent/runtime/loop/toolGuard';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import {
  ToolContext,
  type ITool,
  type ToolContextShape,
  type ToolEnv,
} from '@tools/core/ToolTypes';
import { callRequests } from '@agent/runtime/requests';
import { RunCall, type RunCallShape } from '@agent/runtime/RunCall';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import type { AgentRunShape } from '@agent/runtime/run/AgentRun';
import { ProjectTools, type OpenStep } from '@agent/runtime/loop/step';
import type { PluginToolServices } from '@tools/toolServices';
import type { BoundModel } from '@agent/runtime/modelAccess/ModelAccess';
import { RunHistory } from '@shared/session/runHistory';
import { freshRunState } from '@shared/session/runState';
import { AgentConfigSchema } from '@shared/schemas';
import { noopTrace } from '@test/support/noopTrace';
import { FakeHost, isolatedTestSession } from '@test/support/testKernel';

/** The run a test call is made under: what every fixture names, plus whatever
 *  else of the run the case under test actually reads. */
type TestCallRun = Pick<RunCallShape['run'], 'runId'> &
  Partial<Omit<RunCallShape['run'], 'stopAfterCycle'>> & {
    readonly session: Context.Context<SessionServices>;
  };

/** A run that has opened no step yet, its steps held in the caller's
 *  scope. */
export const noStep = () => ScopedRef.make<OpenStep | null>(() => null);

/** A run fixture's tool inputs: every step offers exactly `tools`, as the
 *  run's own tools over an empty catalog. */
export const testRunTools = (
  tools: Readonly<Record<string, ITool<Error, PluginToolServices>>> = {},
): Pick<AgentRunShape, 'toolInputs'> => ({
  toolInputs: {
    tools: [],
    runTools: Object.values(tools),
    injectTools: false,
    injectInstalled: false,
    held: { warnings: [], loaded: new Map() },
  },
});

/** `tool`'s call on `raw` as the run loop's dispatch makes it: the input
 *  read once by its schema (`readCallInput`), an input it refuses failing
 *  the call with the schema's error. */
export const callTool = <R>(tool: ITool<Error, R>, raw: unknown) => {
  const { decoded } = readCallInput(tool.definition, raw);
  return Exit.isSuccess(decoded)
    ? Effect.updateService(tool.call(decoded.value), ToolContext, (call) => ({
        ...call,
        toolName: tool.definition.name,
      }))
    : Effect.failCause(decoded.cause);
};

/** Every test call is a run's call, as every tool call is. Tests may supply
 *  that run and the roots it answers for; a suite that names no run gets a
 *  fresh one, started on a session of its own (`isolatedTestSession`). The
 *  run's facts (what it read and edited) are read from its session's store,
 *  as a resumed process reads them. The process services the call reads are
 *  the calling fiber's: a suite provides this layer inside its
 *  `SessionGraph` block. */
export function nativeToolTestLayer(
  options: Partial<Omit<ToolEnv, 'cwd'>> &
    Partial<Pick<ToolContextShape, 'callId' | 'emit'>> & {
      run?: TestCallRun;
      origin?: Partial<
        Pick<RunCallShape, 'responseId' | 'logId' | 'script' | 'hookAsks'>
      >;
    } = {},
) {
  return Layer.unwrap(
    Effect.gen(function* () {
      const roots = options.roots ?? (yield* FakeHost).roots;
      const { origin, workingDirectory } = options;
      const run =
        options.run ??
        (yield* Effect.gen(function* () {
          const fresh = yield* isolatedTestSession().pipe(Effect.orDie);
          return {
            runId: yield* publishTestRunStart(fresh),
            session: fresh,
          };
        }));
      const callId = options.callId ?? `call-${crypto.randomUUID()}`;
      // A fixture is the slice of the run its case reads; the run answers for
      // its own config and trace with the inert pair.
      const { session, ...runFields } = run;
      const toolRun: RunCallShape['run'] = {
        config: Schema.decodeUnknownSync(AgentConfigSchema)({
          label: 'test',
          model: 'test-model',
        }),
        // cast: a tool reads only the id and the protocol (for an image's
        // size limit) off the run's model cell.
        model: yield* ScopedRef.make(
          () =>
            ({
              modelId: 'test-model',
              origin: { protocol: 'anthropic-messages' },
            }) as BoundModel,
        ),
        logger: noopTrace,
        steps: yield* noStep(),
        scope: yield* Effect.scope,
        awaitedCalls: Semaphore.makeUnsafe(Number.MAX_SAFE_INTEGER),
        // A root conversation's, which waits on after each cycle.
        stopAfterCycle: false,
        ...runFields,
        runId: run.runId,
      };
      // A test call is no script's unless its origin names one, and issues
      // none; it launches children through the door over its own place in
      // the run.
      const runCall: RunCallShape = {
        run: toolRun,
        responseId: 'test-response',
        logId: `log-${callId}`,
        // The run's rows as the store holds them: what a case seeds
        // (`seedEditedFiles`) is what the call reads.
        state: Context.get(session, RunHistory)
          .load(toolRun.runId)
          .pipe(
            Effect.map((state) => state ?? freshRunState(0)),
            Effect.orDie,
          ),
        script: null,
        scriptCalls: null,
        ...origin,
      };
      const requests = yield* callRequests(toolRun.runId).pipe(
        Effect.provide(session),
      );
      return Layer.mergeAll(
        // A run's call is dispatched in its session's fiber, which the
        // loop's guard and a built-in (`inRunSession`) read the session's
        // services from.
        Layer.succeedContext(session),
        Layer.succeed(ToolContext)({
          callId,
          // A tool called through `callTool` is under its own.
          toolName: 'test_tool',
          runId: toolRun.runId,
          runScope: toolRun.scope,
          // A root conversation waits on, so a reply reaches it.
          canReceiveReplies: true,
          env: {
            roots,
            ...(workingDirectory !== undefined && { workingDirectory }),
            cwd: workingDirectory ?? roots.workspace,
          },
          emit: options.emit ?? (() => Effect.void),
          ...requests,
        } satisfies ToolContextShape),
        Layer.succeed(RunCall)(runCall),
        // The session's plugin services as a step pins them for the call, every
        // plugin on, built in this layer's scope.
        Layer.effectContext(
          Effect.gen(function* () {
            const pinned = yield* Context.get(session, ProjectTools).pin(
              Effect.succeed(new Set<string>()),
            );
            return yield* pinned.services(
              new Set(pinned.plugins.map(({ id }) => id)),
            );
          }),
        ),
      );
    }),
  );
}
