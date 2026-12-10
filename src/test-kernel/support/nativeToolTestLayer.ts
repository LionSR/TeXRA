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

import { callRequests, readCallInput } from '@agent/runtime/loop/toolGuard';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import {
  ToolContext,
  type ITool,
  type ToolContextShape,
  type ToolEnv,
} from '@tools/core/ToolTypes';
import { RunCall, type RunCallShape } from '@agent/runtime/RunCall';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import type { AgentRunShape } from '@agent/runtime/run/AgentRun';
import { ProjectTools, type OpenStep } from '@agent/runtime/loop/step';
import {
  ChildRuns,
  childRuns,
  type PluginToolServices,
} from '@agent/runtime/ToolServices';
import type { BoundModel } from '@agent/runtime/modelAccess/ModelAccess';
import { sessionFsLayer } from '@platform/rootedFs';
import { RunHistory } from '@shared/session/runHistory';
import { freshRunState } from '@shared/session/runState';
import { AgentConfigSchema } from '@shared/schemas';
import { noopTrace } from '@test/support/noopTrace';
import { FakeHost, isolatedTestSession } from '@test/support/testKernel';

/** The run a test call is made under: what every fixture names, plus whatever
 *  else of the run the case under test actually reads. */
type TestCallRun = Pick<RunCallShape['run'], 'runId' | 'toolPolicy'> &
  Partial<RunCallShape['run']> & {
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
    held: { warnings: [], loaded: new Map(), entries: new Map() },
  },
});

/** `tool`'s call on `raw` as the run loop's dispatch makes it: the input
 *  read once by its schema (`readCallInput`), an input it refuses failing
 *  the call with the schema's error. */
export const callTool = <R>(tool: ITool<Error, R>, raw: unknown) => {
  const { decoded } = readCallInput(tool.definition, raw);
  return Exit.isSuccess(decoded)
    ? tool.call(decoded.value)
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
  options: Partial<Omit<ToolEnv, 'run' | 'cwd'>> &
    Partial<Pick<ToolContextShape, 'callId' | 'emit'>> & {
      run?: TestCallRun;
      origin?: Partial<
        Pick<RunCallShape, 'responseId' | 'attempt' | 'logId' | 'script'>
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
            toolPolicy: {},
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
        // A root unless the fixture names its parent edge.
        entry: { parent: null, awaited: false },
        ...runFields,
        runId: run.runId,
        toolPolicy: run.toolPolicy,
      };
      // A test call is no script's unless its origin names one, and issues
      // none; it launches children through the door over its own place in
      // the run.
      const runCall: RunCallShape = {
        run: toolRun,
        responseId: 'test-response',
        attempt: 1,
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
      // A run's requests are its loop's: `callRequests` over the run's
      // cell, under the ids this call's first attempt derives.
      const requests = yield* Effect.map(
        Context.get(session, RunHistory).open(toolRun.runId).pipe(Effect.orDie),
        (cell) =>
          callRequests({
            run: toolRun,
            session,
            commit: cell.append,
            at: { responseId: runCall.responseId, callId },
            entered: { attempt: 1, raised: 0, answer: null },
          }),
      );
      return Layer.mergeAll(
        // A run's call is dispatched in its session's fiber, which the
        // loop's guard and a built-in (`inRunSession`) read the session's
        // services from.
        Layer.succeedContext(session),
        // The call's rooted filesystems, from the same roots it is given.
        sessionFsLayer(roots),
        Layer.succeed(ToolContext)({
          callId,
          env: {
            roots,
            ...(workingDirectory !== undefined && { workingDirectory }),
            cwd: workingDirectory ?? roots.workspace,
            run: runCall.run,
          },
          emit: options.emit ?? (() => undefined),
          requests,
        } satisfies ToolContextShape),
        Layer.succeed(RunCall)(runCall),
        Layer.succeed(ChildRuns)(childRuns(runCall, session)),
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
