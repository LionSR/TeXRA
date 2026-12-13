/**
 * Platform-agnostic secrets provider.
 *
 * Abstracts API key storage/retrieval. Every host serves it from one
 * owner-only file (`FileSecrets`). The store answers only what it
 * holds; a credential that may also come from the environment is read through
 * {@link resolveCredential}, the one secret-then-env ladder.
 */
// Third-party imports
import { Context, Effect, Layer, Stream } from 'effect';
import {
  type CredentialStore,
  routedApiKeyProvider,
  type SecretsFailed,
} from '@texra-ai/llm';
import { type ClientIdentity, SubscriptionAccounts } from '@texra-ai/llm/node';

// Local imports - process notifications
import {
  AppSignals,
  emitAppSignal,
  subscribeAppSignal,
} from '@platform/appSignals';
import {
  SUBSCRIPTION_ROUTES,
  type SessionPlanRoute,
} from '@shared/model/subscriptionAuth';

/**
 * Provider for secure secret storage (API keys, tokens).
 *
 * Every member is an `Effect`, so a caller inside a program gets
 * the failure typed as {@link SecretsFailed} instead of `unknown`, and a
 * credential read is interruptible like the program around it.
 * {@link PlatformSecrets.set} and {@link PlatformSecrets.delete}
 * carry one extra rule: a credential
 * commit survives cancellation. The uninterruptible region is the commit
 * itself and nothing before it — for the file-backed store it begins once
 * the write lane has been entered, inside `FileSecrets`, so a write still
 * queued behind another one can be cancelled. Everything that
 * prepares a write — the lane wait, opening the store — stays interruptible, because interruption there means
 * nothing was written. A post-commit step cannot run as a step after the
 * write: a commit the store landed still exits as interrupted when its caller
 * was cancelled during it, so the step would be skipped over a credential
 * that is now on disk. The host stores therefore own the post-commit facts
 * themselves, in an `Effect.ensuring` finalizer that runs on every exit: the
 * file store tells the `credentialChanged` app signal its layer hands it
 * (`Secrets.announcing`). A writer does not by hand.
 */
export interface PlatformSecrets extends CredentialStore {
  /**
   * List persisted secret names without exposing their values.
   * Used only by credential-audit surfaces.
   */
  listStoredKeys(): Effect.Effect<readonly string[], SecretsFailed>;
}

/**
 * A read-only view for the picker and its change feed. An unreadable
 * session is unknown. Never log the decoder's input, which can include tokens.
 */
export const readSubscriptionStatus = (
  accounts: SubscriptionAccounts['Service'],
  route: SessionPlanRoute,
) =>
  accounts[route]
    .getStatus()
    .pipe(
      Effect.catch((error) =>
        Effect.logWarning(
          `Could not read ${route} status (${error._tag}).`,
        ).pipe(Effect.as(undefined)),
      ),
    );

/**
 * The process's secret store as an Effect service, provided once by the composition root through
 * `processLayer`. The shape is the port itself: a program that reads
 * or writes a credential yields the store's own Effect and matches
 * {@link SecretsFailed}.
 *
 * Both layers also serve the store's `SubscriptionAccounts`, built with it:
 * a program that reads a subscription session reads it from the store in
 * force, and a layer that provides another store provides its accounts.
 *
 * `layer` takes a store built before the runtime (an embedder's, a test's):
 * the service is that value, not a thunk resolved per member call.
 */
export class Secrets extends Context.Service<Secrets, PlatformSecrets>()(
  '@texra-ai/worldline/platform/Secrets',
) {
  static layer(
    secrets: PlatformSecrets,
    client: ClientIdentity,
  ): Layer.Layer<Secrets | SubscriptionAccounts> {
    return withAccounts(Layer.succeed(Secrets)(secrets), client);
  }

  /**
   * A host's store, built by the runtime over the process's signal hub:
   * `make` is handed the announcement (`credentialChanged`) to tell after
   * each write it commits. The host reads the store back from context.
   */
  static announcing(
    make: (announce: (key: string) => void) => PlatformSecrets,
    client: ClientIdentity,
  ): Layer.Layer<Secrets | SubscriptionAccounts, never, AppSignals> {
    return withAccounts(
      Layer.effect(
        Secrets,
        Effect.map(AppSignals, (signals) =>
          make((key) => signals.emit('credentialChanged', { key })),
        ),
      ),
      client,
    ).pipe(
      // A token refresh writes a secret. Reloading the catalog on every
      // write would start another refresh if discovery keeps getting 401.
      // Watch the read-only account status once per store, including changes
      // another host made and sessions a rejected refresh removed.
      Layer.tap(
        Effect.fnUntraced(function* (context) {
          const accounts = Context.get(context, SubscriptionAccounts);
          const writes = yield* subscribeAppSignal('credentialChanged');
          const read = Effect.forEach(
            Object.values(SUBSCRIPTION_ROUTES),
            (route) => readSubscriptionStatus(accounts, route),
          );
          const initial = yield* read;
          yield* writes.pipe(
            Stream.filter(({ key }) => routedApiKeyProvider(key) === undefined),
            Stream.mapEffect(() => read),
            Stream.prepend([initial]),
            Stream.changes,
            Stream.drop(1),
            Stream.runForEach(() =>
              emitAppSignal('modelAccessChanged', undefined),
            ),
            Effect.forkScoped,
          );
        }),
      ),
    );
  }
}

/** `store` and the subscription accounts over the store it serves, signing
 *  in as `client`, the app the process runs (llm names none of its own). */
const withAccounts = <R>(
  store: Layer.Layer<Secrets, never, R>,
  client: ClientIdentity,
): Layer.Layer<Secrets | SubscriptionAccounts, never, R> =>
  Layer.effect(
    SubscriptionAccounts,
    Effect.flatMap(Secrets, (secrets) =>
      SubscriptionAccounts.make(secrets, client),
    ),
  ).pipe(Layer.provideMerge(store));
