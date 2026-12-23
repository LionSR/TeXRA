// Third-party imports
import { Effect, Exit } from 'effect';
import { RpcServer } from 'effect/rpc';
import { describe, expect, it } from 'vitest';

// Local imports
import { serveOverMessages } from '@texra/shared/rpcOverMessages';
import {
  DESKTOP_PROMPT_COMMANDS,
  DesktopPromptRpcs,
} from '@desktop/shared/desktopPromptMessages';
import { makeDesktopPrompts } from '@desktop/main/desktopPromptController';

describe('desktop prompts', () => {
  it('fails a prompt the renderer could not show, rather than reading it as cancelled', async () => {
    const exit = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          // The push and answer callbacks are synchronous, so they fork
          // into this test's own fiber context.
          const fork = Effect.runForkWith(yield* Effect.context<never>());
          let toMain = (_message: unknown): void => {};
          const served = yield* serveOverMessages((_main, message) =>
            Effect.sync(() => toMain(message)),
          );
          const prompts = yield* makeDesktopPrompts((push) => {
            if (push.command === DESKTOP_PROMPT_COMMANDS.SHOW)
              fork(served.receive('main', push.message));
          });
          // The route reads only the message and needs no process service.
          const answer = prompts.routes[DESKTOP_PROMPT_COMMANDS.ANSWER] as (
            request: unknown,
          ) => Effect.Effect<void, Error>;
          toMain = (message) =>
            fork(answer({ command: DESKTOP_PROMPT_COMMANDS.ANSWER, message }));
          yield* Effect.forkScoped(
            RpcServer.make(DesktopPromptRpcs).pipe(
              Effect.provide(
                DesktopPromptRpcs.toLayer({
                  prompt: () => Effect.die(new Error('The overlay broke')),
                  reviewBot: () => Effect.succeed(false),
                  hasUnsavedChanges: () => Effect.succeed(false),
                }),
              ),
              Effect.provideService(RpcServer.Protocol, served.protocol),
            ),
          );
          return yield* Effect.exit(
            prompts.request({ prompt: 'API key', secret: true }),
          );
        }),
      ),
    );
    expect(Exit.isFailure(exit)).toBe(true);
  });
});
