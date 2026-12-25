import { Cause, Effect, Fiber, FiberSet, Latch, type Scope } from 'effect';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import { Rejected } from '@texra-ai/worldline/schemas';
import type { BotReview } from '@texra/shared/session/botReview';
import type { HostFailed, InputField } from '@texra/hosts/uiHosts';
import { hostFailed } from '@texra/controllers/session/hostCallFailure';
import { callOverMessages } from '@texra/shared/rpcOverMessages';
import {
  DESKTOP_PROMPT_COMMANDS,
  DesktopPromptRpcs,
} from '../shared/desktopPromptMessages.js';
import type { DesktopPush } from '../shared/desktopOutboundMessages.js';
import type { DesktopRoutes } from './desktopRoutes.js';

/**
 * The window's prompts: main's client of the renderer's `DesktopPromptRpcs`,
 * for the window's scope. Every prompt finishes: with the renderer's answer,
 * with no answer when the window closes or its document reloads (`reset`)
 * first, since nothing else would answer it, or with the renderer's failure.
 */
export const makeDesktopPrompts = Effect.fnUntraced(function* (
  post: (message: DesktopPush) => void,
): Effect.fn.Return<
  {
    readonly routes: DesktopRoutes<typeof DESKTOP_PROMPT_COMMANDS.ANSWER>;
    readonly request: (
      field: InputField,
    ) => Effect.Effect<string | undefined, HostFailed>;
    reviewBot(review: BotReview): Effect.Effect<boolean, Rejected>;
    /** Whether an editor of the project holds unsaved changes, a hidden
     *  project's included, asked of the current document; null while the
     *  document has not loaded the project. */
    hasUnsavedChanges(key: string): Effect.Effect<boolean | null, Rejected>;
    /** The window's document listens now. A prompt asked while it loads, as
     *  a Bot told of a task at startup asks, waits for this. */
    readonly listening: Effect.Effect<void>;
    readonly reset: Effect.Effect<void>;
  },
  never,
  Scope.Scope
> {
  const { client, receive } = yield* callOverMessages(
    DesktopPromptRpcs,
    (message) =>
      Effect.sync(() =>
        post({ command: DESKTOP_PROMPT_COMMANDS.SHOW, message }),
      ),
  );
  const asking = yield* FiberSet.make();
  // Closed while a document loads: a message posted then reaches nobody.
  const listening = yield* Latch.make();
  const ask = <A, E>(request: Effect.Effect<A, E>) =>
    Effect.acquireUseRelease(
      FiberSet.run(asking, listening.whenOpen(request)),
      Fiber.join,
      Fiber.interrupt,
    );
  return {
    routes: {
      [DESKTOP_PROMPT_COMMANDS.ANSWER]: ({ message }) =>
        // A reply for no call in flight (one whose asker gave up) `rpc`
        // drops.
        receive(message),
    },
    request: ({ prompt, secret }) =>
      ask(client.prompt({ prompt, password: secret ?? false })).pipe(
        Effect.map((value) => value ?? undefined),
        // Ended by a reset or the window's close: no answer. A renderer that
        // could not show or answer the prompt is a failure, not a cancel.
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.logDebug('A prompt ended with no answer').pipe(
                withLogChannel('desktop'),
                Effect.as(undefined),
              )
            : Effect.fail(
                hostFailed(
                  'prompt',
                  Cause.squash(cause),
                  'Could not show the prompt',
                ),
              ),
        ),
      ),
    reviewBot: (review) =>
      ask(client.reviewBot(review)).pipe(
        Effect.mapError(
          () =>
            new Rejected({
              reason: 'Could not display the Bot request. No action was taken.',
            }),
        ),
      ),
    hasUnsavedChanges: (key) =>
      ask(client.hasUnsavedChanges({ key })).pipe(
        Effect.timeout('5 seconds'),
        Effect.mapError(
          () =>
            new Rejected({
              reason:
                'Could not verify unsaved changes. The project was not closed.',
            }),
        ),
      ),
    listening: Effect.asVoid(listening.open),
    reset: Effect.andThen(listening.close, FiberSet.clear(asking)),
  };
});
