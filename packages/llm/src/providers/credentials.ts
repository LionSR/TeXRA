/**
 * The one port the package takes credentials through: a named-secret store.
 * API keys (`apiKey.<provider>`) and the subscription sessions are entries of
 * it. The host serves it from its own store; the package never opens one.
 *
 * A credential that may also come from the environment is read through
 * {@link resolveCredential}, the one secret-then-env ladder. The environment
 * is Effect's ambient `ConfigProvider`, which the host installs.
 */
import { Config, Effect, Option, Result, Schema } from 'effect';

/** Which member of a store failed. */
const SecretsOperationSchema = Schema.Literals([
  'get',
  'set',
  'delete',
  'listStoredKeys',
]);
/** {@link SecretsOperationSchema}'s value. */
export type SecretsOperation = typeof SecretsOperationSchema.Type;

/**
 * The one failure of a credential store, so a caller sees a typed error
 * instead of `unknown`. Its `message` is the text to show; `operation`
 * names the member that failed.
 */
export class SecretsFailed extends Schema.TaggedError<SecretsFailed>()(
  'SecretsFailed',
  {
    operation: SecretsOperationSchema,
    message: Schema.String,
    key: Schema.optional(Schema.String),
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

/**
 * The one credential ladder: the persisted secret under `name`, else the
 * first of `envNames` set in the environment, in order. Both are trimmed and
 * a blank value reads as unset, so an empty variable does not mask anything.
 * The environment comes from the ambient Effect `ConfigProvider`, the live
 * process environment in production; tests replace it through a provider
 * record rather than mutating `process.env`. API keys and the GitHub token
 * both read through here, so the value and the origin a status surface
 * reports can never disagree.
 */
export const resolveCredential = Effect.fnUntraced(function* (
  store: Pick<CredentialStore, 'get'>,
  name: string,
  envNames: readonly string[],
): Effect.fn.Return<
  { readonly value: string | undefined; readonly origin: CredentialOrigin },
  SecretsFailed
> {
  const stored = (yield* store.get(name))?.trim();
  if (stored) return { value: stored, origin: 'secret' as const };
  const fromEnv = yield* Effect.findFirstFilter(envNames, (envName) =>
    envVar(envName).pipe(
      Effect.map((value) => {
        const trimmed = value?.trim();
        return trimmed ? Result.succeed(trimmed) : Result.failVoid;
      }),
    ),
  );
  return Option.isSome(fromEnv)
    ? { value: fromEnv.value, origin: 'env' }
    : { value: undefined, origin: 'none' };
});
