/**
 * The one port the package takes credentials through: a named-secret store.
 * API keys (`apiKey.<provider>`) and the subscription sessions are entries of
 * it. The host serves it from its own store; the package never opens one.
 */
import { Config, Effect, Option, Schema } from 'effect';

/**
 * The one failure of a credential store, so a caller sees a typed error
 * instead of `unknown`. Its `message` is the text to show.
 */
export class SecretsFailed extends Schema.TaggedError<SecretsFailed>()(
  'SecretsFailed',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

/**
 * A store of named secrets. Every member is an `Effect`, so a credential read
 * is interruptible like the program around it and its failure is typed. The
 * host's store owns its write semantics (a commit that survives
 * cancellation, the change signal it publishes).
 */
export interface CredentialStore {
  /** The persisted secret under a name, or `undefined`. */
  get(name: string): Effect.Effect<string | undefined, SecretsFailed>;
  set(name: string, value: string): Effect.Effect<void, SecretsFailed>;
  delete(name: string): Effect.Effect<void, SecretsFailed>;
  /** The names of the persisted secrets, without their values. */
  listStoredKeys(): Effect.Effect<readonly string[], SecretsFailed>;
}

/**
 * Where a resolved credential came from: the host's secret store, the
 * environment, or nowhere. The one vocabulary every status surface and wire
 * message about a credential carries.
 */
export const CredentialOriginSchema = Schema.Literals([
  'secret',
  'env',
  'none',
]);
/** {@link CredentialOriginSchema}'s value. */
export type CredentialOrigin = typeof CredentialOriginSchema.Type;

/** One variable of the ambient environment, read through the ambient
 *  `ConfigProvider`; unset and `''` read as undefined. */
export const envVar = (name: string): Effect.Effect<string | undefined> =>
  Config.String(name).pipe(
    Config.option,
    Config.map(Option.getOrUndefined),
    Effect.orDie,
  );
