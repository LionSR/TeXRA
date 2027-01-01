// Third-party imports
import { layer } from '@effect/vitest';
import { Deferred, Effect, Stream, Context } from 'effect';
import { expect } from 'vitest';
import type { RequestPayload } from '@texra-ai/worldline/schemas';

// Local imports
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { guardedToolCall, readCallInput } from '@agent/runtime/loop/toolGuard';
import { SessionViewAccess } from '@shared/session/runHistory';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import { isolatedTestSession, SessionGraph } from '@test/support/testKernel';
import { PluginManagerTool } from '@builtins/PluginManagerTool';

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
  'a call a hook asks about',
  (it) => {
    // Failure mode: the tool's body asks about other commands, so the hook's
    // ask is left to a body that asks nothing about this one.
    it.effect('a hook asks about a command whose body does not', () =>
      Effect.gen(function* () {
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
