/**
 * How the harness reads the process environment.
 *
 * Effect programs read env through Effect `Config`, served by the
 * `ConfigProvider` `processLayer` installs over the live `process.env`
 * (`nodePlatform`'s, the project's `.env` over it). Tests replace it with a
 * provider record instead of mutating `process.env`.
 *
 * - `fromEnvRecord(process.env)`, not a bare `fromEnv()`: the latter copies
 *   `process.env` once, and the reference default is cached per process, so the
 *   extension's own PATH write, per-call keychain toggles and the per-turn
 *   validation switch would go unseen. `fromEnvRecord` looks each leaf up live.
 * - Not `Config.Boolean`: it accepts only a fixed case-sensitive vocabulary and
 *   fails on anything else. Harness flags read "any non-off value is on".
 * - `orDie` in `envVar` (`@texra-ai/llm`, the one read of a variable):
 *   `Config.String` under `Config.option` fails only on a provider
 *   source error, which `fromEnvRecord` never raises, so the unreachable case is
 *   a loud defect rather than a widened error channel.
 *
 * A user who writes `=0` means off, in every host.
 */
// Node imports
import { userInfo } from 'node:os';

// Third-party imports
import { Effect, Option, Record as EffectRecord, Schema } from 'effect';

import {
  API_KEY_ENV_NAMES,
  apiKeyEnvName,
  type ApiKeyProviderId,
  envVar,
} from '@texra-ai/llm';

import { AppNamespace, appEnvName } from '@utils/system/appNamespace';
import { environment } from '@utils/system/nodeWorkspace';
import { ensureError } from '@utils/errors/errorMessage';
import {
  envNameKey,
  IS_WINDOWS,
  withCommandDirs,
} from '@utils/system/platformPaths';

const ENV_FLAG_OFF_VALUES = new Set(['', '0', 'false', 'no', 'off']);

/**
 * Unset, empty, and the explicit off spellings (`0`, `false`, `no`, `off`,
 * case-insensitive, trimmed) are false; any other value is true, so `=1`,
 * `=true`, and a bare `=yes` all work.
 */
function isEnvFlagValueOn(value: string | undefined): boolean {
  if (value == null) return false;
  return !ENV_FLAG_OFF_VALUES.has(value.trim().toLowerCase());
}

/**
 * Whether `name` is set to something that means "on" (see
 * `isEnvFlagValueOn`): in the process environment, read through the ambient
 * `ConfigProvider`, or in `env` when the caller holds one (the environment a
 * run read).
 */
export const envFlag = (
  name: string,
  env?: Readonly<Record<string, string | undefined>>,
): Effect.Effect<boolean> =>
  env === undefined
    ? Effect.map(envVar(name), isEnvFlagValueOn)
    : Effect.succeed(isEnvFlagValueOn(env[name]));

/** The account's passwd entry could not be read for its login shell. */
class LoginShellUnresolved extends Schema.TaggedError<LoginShellUnresolved>()(
  'LoginShellUnresolved',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/**
 * The path of the person's shell, for a terminal they type in and a report
 * of their setup. On Windows it is `ComSpec`, the shell Windows starts (a
 * `SHELL` there names a Git Bash or MSYS session, not the machine's). On
 * POSIX it is `SHELL`, else the account's passwd entry (a GUI app launchd
 * starts inherits no `SHELL`). `undefined` when none names one. A command
 * the harness runs uses `commandShell` instead.
 */
export const userShell: Effect.Effect<string | undefined> = IS_WINDOWS
  ? envVar('ComSpec')
  : Effect.flatMap(envVar('SHELL'), (shell) => {
      if (shell !== undefined) return Effect.succeed(shell);
      // `userInfo` throws for an account with no passwd entry.
      return Effect.try({
        try: () => userInfo().shell || undefined,
        catch: (cause) =>
          new LoginShellUnresolved({
            message: ensureError(cause).message,
            cause,
          }),
      }).pipe(
        Effect.catch((error) =>
          Effect.as(
            Effect.logWarning(
              `No passwd entry names a login shell: ${error.message}`,
            ),
            undefined,
          ),
        ),
      );
    });

/** The variable a person's own invocation requests an approval policy
 *  with (`<NAMESPACE>_APPROVAL_POLICY`); never a project's `.env`, and never
 *  a nested process's. */
export const approvalPolicyEnv = (namespace: string): string =>
  appEnvName(namespace, 'APPROVAL_POLICY');

/**
 * `env` as a child process starts from it: on the PATH extended with the
 * app's command directories (`withCommandDirs`, so a GUI-launched host's
 * child finds what its probes found), minus every provider API-key variable
 * the harness reads as its own credential ({@link API_KEY_ENV_NAMES}) and the
 * requested approval policy ({@link approvalPolicyEnv}). What a child prints
 * lands in tool results and the transcript, so the key is never there to
 * print. `keep` names the one provider whose key a child agent CLI
 * authenticates with itself. Windows matches variable names
 * case-insensitively, as its environment does.
 */
const childEnv = Effect.fn('envFlags.childEnv')(function* (
  env: Readonly<Record<string, string | undefined>>,
  keep?: ApiKeyProviderId,
): Effect.fn.Return<Record<string, string>> {
  // Read where served, not required: every process runtime serves it (its
  // stores require it), and a bare program outside one has no app whose
  // variable a child could inherit.
  const namespace = yield* Effect.serviceOption(AppNamespace);
  const kept = keep === undefined ? undefined : apiKeyEnvName(keep);
  // A project's `.env` never reaches a nested harness process as a requested
  // approval policy: only the user's own invocation asks for one.
  const withheld = new Set(
    [
      ...API_KEY_ENV_NAMES.filter((name) => name !== kept),
      ...Option.toArray(Option.map(namespace, approvalPolicyEnv)),
    ].map(envNameKey),
  );
  return yield* withCommandDirs(
    EffectRecord.filter(
      env,
      (value, name): value is string =>
        value !== undefined && !withheld.has(envNameKey(name)),
    ),
  );
});

/**
 * The environment a child process starts from: this machine's, never the
 * project's `.env`. A project the user only opened must not choose the
 * program, or what it loads.
 */
export const inheritedEnv: Effect.Effect<Record<string, string>> =
  Effect.suspend(() => childEnv(process.env));

/**
 * {@link inheritedEnv} with the project's `.env` over it (`environment`): for
 * the shell commands and agent CLIs a run starts under its approval policy,
 * and nothing else.
 */
export const inheritedProjectEnv = (keep?: ApiKeyProviderId) =>
  Effect.flatMap(environment, (env) => childEnv(env, keep));
