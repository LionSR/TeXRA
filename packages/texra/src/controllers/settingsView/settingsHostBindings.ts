/**
 * The table a GUI host binds behind the shared settings body
 * (`settingsViewBody.ts`): everything the host performs its own way,
 * and nothing it decides.
 */
import { Cause, Effect, Fiber, Schema, SubscriptionRef } from 'effect';
import type { RpcGroup } from 'effect/rpc';

import {
  sessionFsLayer,
  type ProcessServices,
  type ScopedFork,
} from '@texra-ai/worldline/host';
import { withLogChannel, type StorageFs } from '@texra-ai/worldline/plugins';
import { formatError } from '@texra-ai/worldline/schemas';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type { Dialogs, ExternalOpener } from '@texra/hosts/uiHosts';
import type {
  SubscriptionAccount,
  SubscriptionProviderId,
} from '@texra/controllers/modelAccess/subscriptionProviders';
import type {
  SettingsHostState,
  SettingsRpcs,
} from '@texra/shared/settingsView/settingsViewMessages';

/** A host binding's program: it may fail, over the process's services. */
export type HostEffect<A = void> = Effect.Effect<A, Error, ProcessServices>;

export const SETTINGS_LOG_CHANNEL = 'SettingsView';

/** A settings page or command that could not answer. The message is the
 *  sentence the user reads. */
export class SettingsRequestFailed extends Schema.TaggedError<SettingsRequestFailed>()(
  'SettingsRequestFailed',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/** What a host performs its own way behind the settings body. */
export interface SettingsHostBindings {
  readonly dialogs: Dialogs;
  readonly externalOpener: ExternalOpener;
  /** Open a file to read or edit it. The body reports a failed open, so
   *  the host shows nothing of its own. */
  openPath(filePath: string): HostEffect;
  /** Open a folder in the system's file manager, as the window host's
   *  `openDirectory` does. */
  openDirectory(directory: string): HostEffect;
  /** Run one subscription's sign-in (`SubscriptionProvider.signIn`) over
   *  this host's prompts and answer the account: a sign-in again to
   *  `account` when given, else an added account. The body tells the user
   *  how it ended; a user who backs out of a prompt fails with `Cancelled`,
   *  which the body leaves unsaid. */
  signInSubscription(
    providerId: SubscriptionProviderId,
    account?: string,
  ): HostEffect<SubscriptionAccount>;
  /** Run a command in a terminal the user sees and can type into. */
  runInTerminal(name: string, command: string): HostEffect;
}

/** What the settings body is built over. */
export interface SettingsViewBodyPorts {
  readonly roots: WorkspaceRoots;
  readonly bindings: SettingsHostBindings;
  /** Runs each command for as long as the host's window or activation lives,
   *  so a sign-in or an install outlives the view it was asked from. */
  readonly fork: ScopedFork<ProcessServices>;
}

/** The handlers of the procedures, as `SettingsRpcs` types them. */
export type SettingsProcedures = RpcGroup.HandlersFrom<
  RpcGroup.Rpcs<typeof SettingsRpcs>
>;

/**
 * What a settings page's data is read from. A mutation says which input it
 * changed, never which page shows it; each page names the inputs it
 * follows. `view` is the open view shown again, which every page follows.
 */
export type SettingsInput =
  | 'view'
  | 'settings'
  | 'credentials'
  | 'models'
  | 'subscriptions'
  | 'usage'
  | 'plugins'
  | 'latex';

/**
 * How many times each input changed since the view's body was built (absent
 * is none). A page rebuilds when a count it follows moved, so only the latest
 * counts matter: a page that skips an intermediate value has lost no change.
 */
export type SettingsInputCounts = Readonly<
  Partial<Record<SettingsInput, number>>
>;

/** One page of the view: its field of the host state, rebuilt as its inputs
 *  change. */
export interface SettingsPage {
  readonly follows: readonly SettingsInput[];
  readonly build: Effect.Effect<
    SettingsHostState,
    Error,
    ProcessServices | StorageFs
  >;
}

/** How the settings body tells the user and repaints, as its page modules
 *  use it. */
export interface SettingsPresentation {
  /** Say an input changed; the pages that follow it rebuild. */
  changed(input: SettingsInput): Effect.Effect<void>;
  /** An informational notice the program does not wait on. */
  notice(message: string): Effect.Effect<void>;
  /** An error notice the program does not wait on; logged as well. */
  alert(message: string): Effect.Effect<void>;
  /** {@link alert} for `prefix: reason`. */
  report(prefix: string, cause: unknown): Effect.Effect<void>;
  /** Run `program`, reporting its failure as `prefix: reason`. */
  reported<E, R>(
    prefix: string,
    program: Effect.Effect<void, E, R>,
  ): Effect.Effect<void, never, R>;
  /** Finish a page's or a follower's program: a failure it did not report
   *  itself is reported here. */
  finish(
    work: Effect.Effect<unknown, unknown, ProcessServices | StorageFs>,
  ): Effect.Effect<void, never, ProcessServices>;
  /** Run a command's program to its end, whoever still waits for it. */
  run(
    work: Effect.Effect<unknown, unknown, ProcessServices | StorageFs>,
  ): Effect.Effect<void>;
}

/** The presentation every page of the body reports through: a notice never
 *  holds the program that raised it. */
export function settingsPresentation(
  { bindings, fork, roots }: SettingsViewBodyPorts,
  inputs: SubscriptionRef.SubscriptionRef<SettingsInputCounts>,
): SettingsPresentation {
  const alert = (message: string) =>
    Effect.andThen(
      Effect.logError(message).pipe(withLogChannel(SETTINGS_LOG_CHANNEL)),
      bindings.dialogs.notify('error', message),
    );
  const report = (prefix: string, cause: unknown) =>
    alert(formatError(prefix, cause));
  const finish: SettingsPresentation['finish'] = (work) =>
    work.pipe(
      Effect.asVoid,
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : report(
              'The settings view could not complete that action',
              Cause.squash(cause),
            ),
      ),
      withLogChannel(SETTINGS_LOG_CHANNEL),
      Effect.provide(sessionFsLayer(roots)),
    );
  return {
    changed: (input) =>
      SubscriptionRef.update(inputs, (counts) => ({
        ...counts,
        [input]: (counts[input] ?? 0) + 1,
      })),
    notice: (message) => bindings.dialogs.notify('info', message),
    alert,
    report,
    finish,
    run: (work) => Effect.suspend(() => Fiber.join(fork(finish(work)))),
    // An interrupt is the window or activation closing, which leaves nobody
    // to report to, so it passes through rather than raising a dialog.
    reported: (prefix, program) =>
      program.pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : report(prefix, Cause.squash(cause)),
        ),
      ),
  };
}
