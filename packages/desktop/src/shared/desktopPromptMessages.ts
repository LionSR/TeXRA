// Main asks the renderer for user input or the state of a project’s editors:
// the renderer serves `DesktopPromptRpcs` and main calls it, each `rpc`
// message carried by one command of the window's command channel.
import { Schema } from 'effect';
import { CoordinatorReview } from '@texra/shared/session/coordinatorReview';
import { Rpc, RpcGroup } from 'effect/rpc';

import {
  RpcClientMessageSchema,
  RpcServerMessageSchema,
} from '@texra/shared/rpcOverMessages';

export const DESKTOP_PROMPT_COMMANDS = Object.freeze({
  /** Main to renderer: a message of main's client. */
  SHOW: 'desktop:showPrompt',
  /** Renderer to main: a message of the renderer's server. */
  ANSWER: 'desktop:settlePrompt',
} as const);

export const DesktopPromptRpcs = RpcGroup.make(
  // Only an explicit false authorizes closing. A project that isn't ready
  // has no reliable answer, even if no editors have mounted yet.
  Rpc.make('hasUnsavedChanges', {
    payload: { key: Schema.NonEmptyString },
    success: Schema.NullOr(Schema.Boolean),
  }),
  Rpc.make('reviewCoordinator', {
    payload: CoordinatorReview,
    success: Schema.Boolean,
  }),
  // A cancelled or replaced prompt answers null.
  Rpc.make('prompt', {
    payload: {
      prompt: Schema.String,
      password: Schema.Boolean,
    },
    success: Schema.NullOr(Schema.String),
  }),
);

export const DesktopShowPromptMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_PROMPT_COMMANDS.SHOW),
  message: RpcClientMessageSchema,
});

export const DesktopAnswerPromptMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_PROMPT_COMMANDS.ANSWER),
  message: RpcServerMessageSchema,
});
