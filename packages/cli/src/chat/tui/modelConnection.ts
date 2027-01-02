// The chat's "no model connected yet" state: the fact itself, the wait a
// message typed before connecting goes through, and re-resolving the chat's
// model once a credential lands (every model-access change this process
// announces). The "Connect a model" panel is the `/login` form in
// connect mode; everything else about the state lives here.

import { signal } from '@lit-labs/signals';
import { Effect, Latch, Stream } from 'effect';

import {
  type ProcessServices,
  type RunModelCandidate,
  type RunModelDecisionReason,
  subscribeModelAccessChanges,
} from '@texra-ai/worldline/host';
import {
  type ConfigProvider,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { SETUP_AGENT_NAME } from '@texra/agent/entryAgent';
import { selectCliRunnableModel } from '@cli/runtime/models/modelAccess';
import { resolveSetupLaunchModel } from '@texra/model/setupCredentialAccess';

import {
  patchSessionMeta,
  rootRunId,
  sessionMeta,
  setTransientNotice,
} from './state/cliState';
import {
  appendLocalErrorTranscript,
  appendLocalNotice,
} from './state/transcript';
import type { ChatSessionController } from '../chatSessionController';

/** What a chat says to do about a model that cannot run. */
export const CHAT_KEY_RECOVERY = 'Sign in or add an API key with /login.';

/** The model a chat run takes, worded in the chat's terms when none can. */
export const selectChatModel = (
  config: ConfigProvider,
  candidate: RunModelCandidate,
) =>
  selectCliRunnableModel([candidate], {
    config,
    recovery: CHAT_KEY_RECOVERY,
  });

/**
 * No model route is usable yet: the chat opened without a credential, so the
 * "Connect a model" panel owns the first foreground slot and a submitted
 * message waits for a connection instead of failing. A process fact, not a
 * session one, so `/clear` leaves it alone.
 */
export const modelConnectionNeeded = signal(false);

/** The chat's model, connected or awaited: chat messages wait in order until
 *  it is (slash commands never wait: `/login` is how a connection happens). */
export interface ModelConnection {
  /** Waits until a model is connected; with none, puts the connect panel
   *  back in front first. */
  readonly connected: Effect.Effect<void>;
  /** The model is connected: every waiting message goes out. */
  readonly open: Effect.Effect<void>;
}

/** The chat's model connection, open unless {@link modelConnectionNeeded}.
 *  `openConnectPanel` puts the "Connect a model" panel in front. */
export function makeModelConnection(
  openConnectPanel: () => void,
): ModelConnection {
  const latch = Latch.makeUnsafe(!modelConnectionNeeded.get());
  return {
    connected: Effect.suspend(() => {
      if (Latch.isOpen(latch)) return Effect.void;
      setTransientNotice(
        'Connect a model and your message will be sent right away.',
      );
      openConnectPanel();
      return Latch.await(latch);
    }),
    open: Effect.sync(() => {
      Latch.openUnsafe(latch);
    }),
  };
}

/**
 * Startup's check: record whether the chat opens without a usable model, and
 * answer the model a setup conversation starts on (null: none known). A
 * check that cannot be answered is not "no credential": the connect panel is
 * not forced on a user who may have one, the failure is said as a startup
 * notice, and the chat's model is resolved when a run asks for it.
 */
export const checkModelConnection = Effect.fn('checkModelConnection')(
  function* (config: ConfigProvider) {
    const probe = yield* Effect.result(resolveSetupLaunchModel(config));
    if (probe._tag === 'Failure') {
      yield* Effect.logWarning(
        `Setup credential check failed: ${probe.failure.message}`,
      ).pipe(withLogChannel('Setup Credentials'));
      return {
        setupModel: null,
        notice: `The model credential check failed, so no model was resolved at startup: ${probe.failure.message}`,
      };
    }
    modelConnectionNeeded.set(probe.success === null);
    return { setupModel: probe.success, notice: undefined };
  },
);

/**
 * While the chat has no model, re-check on every model-access change, from
 * whichever surface made it (`/login`, `/key`, `/config`, a settings view).
 * When a model can answer: clear the state, resolve the chat's model the way
 * startup does, then let the waiting messages go.
 */
export const followModelConnection = (
  config: ConfigProvider,
  modelSource: RunModelDecisionReason,
  connection: ModelConnection,
  inOrder: ChatSessionController['inOrder'],
): Effect.Effect<void, never, ProcessServices> =>
  Stream.runForEach(Stream.unwrap(subscribeModelAccessChanges), () =>
    inOrder(connectChatModel(config, modelSource, connection)),
  );

const connectChatModel = Effect.fn('connectChatModel')(function* (
  config: ConfigProvider,
  modelSource: RunModelDecisionReason,
  connection: ModelConnection,
) {
  if (!modelConnectionNeeded.get()) return;
  // A check that cannot be answered fails to the transcript report below and
  // leaves the panel state as it was.
  const setupModel = yield* resolveSetupLaunchModel(config);
  if (setupModel === null) return;
  modelConnectionNeeded.set(false);
  // The waiting messages go whether or not the model resolves: a failure is
  // said in the transcript, and a run resolves the model again when it starts.
  yield* Effect.suspend(() => {
    // A resumed setup conversation keeps the model it ran on.
    const { chat, model } = sessionMeta.get();
    const setup = chat.label === SETUP_AGENT_NAME && !rootRunId.get();
    return selectChatModel(config, {
      model: setup ? setupModel : model,
      reason: modelSource,
    });
  }).pipe(
    Effect.map(({ model }) => {
      patchSessionMeta({ model });
      appendLocalNotice(`Model connected: ${model}.`);
    }),
    reportInTranscript,
    Effect.ensuring(connection.open),
  );
}, reportInTranscript);

// Every step already speaks in the transcript; a failure or defect in one does
// too. An interruption is the chat closing, not a failure, so it goes on.
function reportInTranscript<A, E, R>(
  self: Effect.Effect<A, E, R>,
): Effect.Effect<A | void, never, R> {
  const report = (error: unknown) =>
    Effect.sync(() => appendLocalErrorTranscript(toErrorMessage(error)));
  return self.pipe(Effect.catch(report), Effect.catchDefect(report));
}
