// The install record (`plugins.installed`) in the global state every
// host shares, the trust given to each plugin included: read and validated
// whole, and changed only as one read-modify-write at the store's authority,
// so two hosts changing it at once lose nothing and no lock is taken.

// Third-party imports
import { Effect, Result, Schema } from 'effect';

// Local imports - shared contracts
import { InstalledPluginSchema, type InstalledPlugin } from '@shared/schemas';

// Local imports - plugin reading
import type { SettingsStores } from '@shared/config/settings';
import type { StateKey } from '@shared/state/stateSettings';
import { PluginError, PluginRequestError } from './pluginManifest';

/**
 * The roots every host's plugin actions run over: the global state the
 * record lives in, and the global storage the managed plugins live under,
 * the same two for the CLI, the extension and the desktop.
 */
export type PluginEnv = Pick<SettingsStores, 'globalState'> & {
  readonly globalStorage: string;
};

/** The install record's key; its value is every installed plugin. */
export const INSTALLED_PLUGINS_KEY = Object.freeze({
  key: 'plugins.installed',
  schema: Schema.Array(InstalledPluginSchema),
} as const satisfies StateKey<readonly InstalledPlugin[]>);

/** The record as its schema reads it: absent is empty, anything that does
 *  not validate refuses, so a change never writes over it and loses it. */
function storedRecord(stored: unknown) {
  if (stored === undefined)
    return Result.succeed<readonly InstalledPlugin[]>([]);
  return Schema.decodeUnknownResult(INSTALLED_PLUGINS_KEY.schema)(stored).pipe(
    Result.mapError(
      (error) =>
        new PluginError({
          message: `The installed plugin record (${INSTALLED_PLUGINS_KEY.key}) is unreadable: ${error.message}`,
        }),
    ),
  );
}

/** The install record, as one read. */
export function readInstalled(stores: Pick<SettingsStores, 'globalState'>) {
  return stores.globalState.get(INSTALLED_PLUGINS_KEY.key).pipe(
    Effect.mapError((error) => new PluginError({ message: error.message })),
    Effect.flatMap((stored) => Effect.fromResult(storedRecord(stored))),
  );
}

/**
 * Change the record as one read-modify-write at the store's authority
 * (`StateStore.modify`), so two hosts changing it at once never lose each
 * other's change. `change` may refuse, and nothing is written.
 */
export function modifyInstalled<A>(
  stores: Pick<SettingsStores, 'globalState'>,
  change: (
    current: readonly InstalledPlugin[],
  ) => Result.Result<
    readonly [readonly InstalledPlugin[], A],
    PluginError | PluginRequestError
  >,
) {
  const { key } = INSTALLED_PLUGINS_KEY;
  return stores.globalState
    .modify([key], (stored) =>
      Result.flatMap(storedRecord(stored[key]), (current) =>
        Result.map(
          change(current),
          ([next, value]) => [value, { [key]: next }] as const,
        ),
      ),
    )
    .pipe(
      Effect.mapError((error) =>
        error._tag === 'StateWriteFailed'
          ? new PluginError({ message: error.message })
          : error,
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

/** Replace the recorded plugin named `name` with `update(found)`. */
export const updateInstalled = (
  stores: Pick<SettingsStores, 'globalState'>,
  name: string,
  update: (found: InstalledPlugin) => InstalledPlugin,
) =>
  modifyInstalled(stores, (current) =>
    Result.map(
      findInstalled(current, name),
      (found) =>
        [
          current.map((entry) => (entry === found ? update(found) : entry)),
          undefined,
        ] as const,
    ),
  );
