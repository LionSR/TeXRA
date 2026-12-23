// The install record (`plugins.records`) in the application state every
// host shares (`AppState`), the trust given to each plugin included: read and
// validated whole, and changed only as one read-modify-write at the store's
// authority, so two hosts changing it at once lose nothing and no lock is
// taken.

// Third-party imports
import { Effect, Equal, Result, Schema } from 'effect';

// Local imports - shared contracts
import { InstalledPluginSchema, type InstalledPlugin } from '@shared/schemas';

// Local imports - plugin reading
import { AppState, Settings } from '@shared/config/settings';
import type { StateKey } from '@shared/state/stateSettings';
import { ioError, PluginError, PluginRequestError } from './pluginManifest';

/** The install record's key; its value is every installed plugin.
 *  `plugins.installed` holds an earlier build's record and is left alone. */
const INSTALLED_PLUGINS_KEY = Object.freeze({
  key: 'plugins.records',
  schema: Schema.Array(InstalledPluginSchema),
} as const satisfies StateKey<readonly InstalledPlugin[]>);

/** The install record, as one read: absent is empty, invalid refuses. */
export const readInstalled = Effect.flatMap(AppState, (state) =>
  Settings.stored(state, INSTALLED_PLUGINS_KEY),
).pipe(
  Effect.mapError(ioError),
  Effect.map((installed) => installed ?? []),
);

/**
 * Change the record as one read-modify-write at the store's authority
 * (`StateStore.modify`), so two hosts changing it at once never lose each
 * other's change. `change` may refuse, and nothing is written.
 */
export function modifyInstalled<A>(
  change: (
    current: readonly InstalledPlugin[],
  ) => Result.Result<
    readonly [readonly InstalledPlugin[], A],
    PluginError | PluginRequestError
  >,
) {
  // An invalid record refuses the change, which would write over it.
  return Effect.flatMap(AppState, (state) =>
    Settings.modifyState(state, INSTALLED_PLUGINS_KEY, (stored) =>
      Result.flatMap(Result.mapError(stored, ioError), (current) =>
        Result.map(
          change(current ?? []),
          ([next, value]) => [value, next] as const,
        ),
      ),
    ),
  ).pipe(
    Effect.mapError((error) =>
      error._tag === 'StateWriteFailed' ? ioError(error) : error,
    ),
  );
}

/** The recorded plugin named `name`, or a request error naming the rest. */
export function findInstalled(
  installed: readonly InstalledPlugin[],
  name: string,
): Result.Result<InstalledPlugin, PluginRequestError> {
  const found = installed.find((plugin) => plugin.name === name);
  if (found) return Result.succeed(found);
  const names = installed.map((plugin) => plugin.name);
  return Result.fail(
    new PluginRequestError({
      message:
        names.length === 0
          ? `No plugin named ${name} is installed. No plugins are installed.`
          : `No plugin named ${name} is installed. Installed: ${names.join(', ')}.`,
    }),
  );
}

/** The recorded plugins named `names`, in that order, or every one when
 *  `names` is empty; a name not recorded is a request error. */
export const namedInstalled = (
  installed: readonly InstalledPlugin[],
  names: readonly string[],
) =>
  names.length === 0
    ? Effect.succeed(installed)
    : Effect.forEach(names, (name) =>
        Effect.fromResult(findInstalled(installed, name)),
      );

/** A trust review or fetch applies only to the installation it started
 *  from. Disabling by name acts on the current installation directly. */
export const updateInstalled = (
  target: InstalledPlugin | string,
  update: (found: InstalledPlugin) => InstalledPlugin,
) =>
  modifyInstalled((current) => {
    const name = typeof target === 'string' ? target : target.name;
    return Result.flatMap(findInstalled(current, name), (found) => {
      if (typeof target !== 'string' && !Equal.equals(target, found))
        return Result.fail(
          new PluginRequestError({
            message: `Plugin ${name} changed. Check the current installation and try again.`,
          }),
        );
      return Result.succeed([
        current.map((entry) => (entry === found ? update(found) : entry)),
        undefined,
      ] as const);
    });
  });
