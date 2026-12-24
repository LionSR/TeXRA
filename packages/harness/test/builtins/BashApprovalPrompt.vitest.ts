// Third-party imports
import { layer } from '@effect/vitest';
import { Deferred, Effect, Fiber, Schema, Stream, Context } from 'effect';
import { expect } from 'vitest';
import type { RequestPayload } from '@texra-ai/worldline/schemas';
import { defineTool } from '@texra-ai/worldline/plugins';
import { humanGrant } from '@agent/runtime/runGrants';

// Local imports
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { guardedToolCall, readCallInput } from '@agent/runtime/loop/toolGuard';
import { Approvals, SessionViewAccess } from '@shared/session/runHistory';
import {
  setTestApprovalPolicy,
  publishTestRunStart,
} from '@test/support/sessionTestUtils';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import { isolatedTestSession, SessionGraph } from '@test/support/testKernel';
import { PluginManagerTool } from '@builtins/PluginManagerTool';
import { commandTool } from '@test/agent/progressTestUtils';

/** Watch the requests in a scoped fiber, as a real host surface does. */
function watchRequests(session: Context.Context<SessionServices>) {
  return Effect.gen(function* () {
    const opened: RequestPayload[] = [];
    const firstOpened = yield* Deferred.make<void>();

    const seen = new Set<string>();
    yield* Effect.forkScoped(
      Stream.runForEach(
        Context.get(session, SessionViewAccess).reader.listings,
        (view) =>
          Effect.gen(function* () {
            for (const { requestId, payload } of view.requests) {
              if (seen.has(requestId)) continue;
              seen.add(requestId);
              opened.push(payload);
              yield* Deferred.succeed(firstOpened, undefined);
            }
          }),
      ),
    );

    return {
      opened,
      firstOpened: Deferred.await(firstOpened),
    };
  });
}

// Live clock: the session's publisher and readers run on real turns.
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'command approval queueing',
  (it) => {
    // The project's policy is the fake host's setting, shared by the file,
    // so each test sets the one it runs under.
    it.effect(
      'a command grant turned on answers the open request it covers',
      () =>
        Effect.gen(function* () {
          yield* setTestApprovalPolicy('ask');
          const session = yield* isolatedTestSession();
          const runId = yield* publishTestRunStart(session);
          const requests = yield* watchRequests(session);

          const request = (command: string) =>
            guardedToolCall(
              commandTool,
              readCallInput(commandTool.definition, { command }),
            ).pipe(
              Effect.provide(
                nativeToolTestLayer({
                  run: { runId, session },
                }),
              ),
            );

          const first = yield* Effect.forkScoped(request('echo first'));
          yield* requests.firstOpened;
          expect(requests.opened).toMatchObject([
            { kind: 'bash', data: { command: 'echo first' } },
          ]);

          // The grant, once recorded, answers the waiting request; the
          // next command runs under the grant without asking.
          yield* Context.get(session, Approvals).change(
            runId,
            humanGrant(['bash'], true),
          );
          expect(yield* Fiber.join(first)).toMatchObject({
            status: 'executed',
          });
          expect(yield* request('echo second')).toMatchObject({
            status: 'executed',
          });
          expect(requests.opened).toHaveLength(1);
        }),
    );

    // The grant that approves a request as it opens answers it while it
    // waits: a call of a tool that is not the shell is `all`'s, at open and
    // when that grant is turned on later.
    it.effect(
      'the `all` grant turned on answers a waiting call of a tool that is not the shell',
      () =>
        Effect.gen(function* () {
          yield* setTestApprovalPolicy('ask');
          const session = yield* isolatedTestSession();
          const runId = yield* publishTestRunStart(session);
          const requests = yield* watchRequests(session);

          const call = yield* Effect.forkScoped(
            guardedToolCall(
              callTool,
              readCallInput(callTool.definition, { target: 'arXiv' }),
            ).pipe(
              Effect.provide(
                nativeToolTestLayer({
                  run: { runId, session },
                }),
              ),
            ),
          );
          yield* requests.firstOpened;
          expect(requests.opened).toEqual([
            {
              kind: 'toolCall',
              data: { tool: 'publish', input: { target: 'arXiv' } },
            },
          ]);
          yield* Context.get(session, Approvals).change(
            runId,
            humanGrant(['all'], true),
          );
          expect(yield* Fiber.join(call)).toMatchObject({
            status: 'executed',
          });
        }),
    );

    // Failure mode: the tool's body asks about other commands, so the hook's
    // ask is left to a body that asks nothing about this one.
    it.effect('a hook asks about a command whose body does not', () =>
      Effect.gen(function* () {
        yield* setTestApprovalPolicy('yolo');
        const session = yield* isolatedTestSession();
        const runId = yield* publishTestRunStart(session);
        const requests = yield* watchRequests(session);

        yield* Effect.forkScoped(
          guardedToolCall(
            PluginManagerTool,
            readCallInput(PluginManagerTool.definition, { command: 'list' }),
            {
              outcomes: [
                {
                  event: 'PreToolUse',
                  plugin: 'plugin:policy',
                  decision: 'ask',
                  reason: null,
                  updatedInput: null,
                  context: null,
                },
              ],
              fromHook: (input) => input,
            },
          ).pipe(
            Effect.provide(nativeToolTestLayer({ run: { runId, session } })),
          ),
        );
        yield* requests.firstOpened;
        expect(requests.opened).toEqual([
          {
            kind: 'toolCall',
            data: { tool: 'plugin_manager', input: { command: 'list' } },
          },
        ]);
      }),
    );
  },
);

/** A tool that is not the shell: only the `all` grant answers its calls. */
const callTool = defineTool({
  name: 'publish',
  description: 'Publish to an archive.',
  schema: Schema.Struct({ target: Schema.String }),
  requiresApproval: true,
  execute: ({ target }) => Effect.succeed(`published to ${target}`),
});
