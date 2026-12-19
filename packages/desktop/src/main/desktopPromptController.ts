import { Effect, Fiber, FiberSet, type Scope } from 'effect';
import { RpcClient } from 'effect/rpc';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import { Rejected } from '@texra-ai/worldline/schemas';
import type { CoordinatorReview } from '@texra/shared/session/coordinatorReview';
import type { InputField } from '@texra/hosts/uiHosts';
import { callOverMessages } from '@texra/shared/rpcOverMessages';
import {
  DESKTOP_PROMPT_COMMANDS,
  DesktopAnswerPromptMessageSchema,
  DesktopPromptRpcs,
} from '../shared/desktopPromptMessages.js';
import type { DesktopPush } from '../shared/desktopOutboundMessages.js';
import { parsedRoute, type DesktopCommandRoutes } from './desktopIpcTypes.js';

/**
 * The window's prompts: main's client of the renderer's `DesktopPromptRpcs`,
 * for the window's scope. Every prompt finishes: with the renderer's answer,
 * or with no answer when the window closes or its document reloads
 * (`reset`) first, since nothing else would answer it.
 */
export const makeDesktopPrompts = Effect.fnUntraced(function* (
  post: (message: DesktopPush) => void,
): Effect.fn.Return<
  {
    readonly routes: DesktopCommandRoutes;
    readonly request: (field: InputField) => Effect.Effect<string | undefined>;
    reviewCoordinator(
      review: CoordinatorReview,
    ): Effect.Effect<boolean, Rejected>;
    /** Ask the current renderer immediately before closing a project. */
    checkProjectClean(key: string): Effect.Effect<void, Rejected>;
    readonly reset: Effect.Effect<void>;
  },
  never,
  Scope.Scope
> {
  const { protocol, receive } = yield* callOverMessages((message) =>
    Effect.sync(() => post({ command: DESKTOP_PROMPT_COMMANDS.SHOW, message })),
  );
  const client = yield* RpcClient.make(DesktopPromptRpcs).pipe(
    Effect.provideService(RpcClient.Protocol, protocol),
  );
  const asking = yield* FiberSet.make();
  const ask = <A, E>(request: Effect.Effect<A, E>) =>
    Effect.acquireUseRelease(
      FiberSet.run(asking, request),
      Fiber.join,
      Fiber.interrupt,
    );
  return {
    routes: {
      [DESKTOP_PROMPT_COMMANDS.ANSWER]: parsedRoute(
        DesktopAnswerPromptMessageSchema,
        // A reply for no call in flight (one whose asker gave up) `rpc`
        // drops.
        ({ message }) => receive(message),
      ),
    },
    request: ({ prompt, secret }) =>
      ask(client.prompt({ prompt, password: secret ?? false })).pipe(
        Effect.map((value) => value ?? undefined),
        // Ended by a reset or the window's close (or a renderer that could
        // not answer): no answer.
        Effect.catchCause((cause) =>
          Effect.logDebug('A prompt ended with no answer').pipe(
            Effect.annotateLogs({ data: cause }),
            withLogChannel('desktop'),
            Effect.as(undefined),
          ),
        ),
      ),
    reviewCoordinator: (review) =>
      ask(client.reviewCoordinator(review)).pipe(
        Effect.mapError(
          () =>
            new Rejected({
              reason:
                'Could not display the Coordinator request. No action was taken.',
            }),
        ),
      ),
    checkProjectClean: Effect.fn('desktop.checkProjectClean')(function* (
      key: string,
    ) {
      const dirty = yield* ask(client.hasUnsavedChanges({ key })).pipe(
        Effect.timeout('5 seconds'),
        Effect.mapError(
          () =>
            new Rejected({
              reason:
                'Could not verify unsaved changes. The project was not closed.',
            }),
        ),
      );
      if (dirty !== false)
        return yield* new Rejected({
          reason:
            dirty === true
              ? 'Save or discard unsaved changes in the project before closing it.'
              : 'The project is not loaded. Check the Projects list and try again.',
        });
    }),
    reset: FiberSet.clear(asking),
  };
});
