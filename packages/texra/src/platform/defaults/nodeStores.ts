/**
 * The JSON stores a Node-family host (CLI, desktop, extension) opens while
 * it composes its process.
 */

// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect, Result, Schema } from 'effect';

// Local imports
import {
  JsonStore,
  projectValue,
  resolveGlobalStoragePath,
  resolveWorkspaceStoragePath,
  type JsonConfigProviderOptions,
} from '@texra-ai/worldline/node';
import {
  type ConfigTarget,
  type SettingsCatalog,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';

import {
  TEXRA_CONFIG_FILE_NAME,
  workspaceTexraConfigPath,
} from './nodeStorage';

/** Inspect one file version. A user's file is shared by builds that may
 *  define different keys. Only an unknown project key warrants a warning. */
function configFileWarnings(
  catalog: SettingsCatalog,
  store: JsonStore,
  target: ConfigTarget,
) {
  const warnings: string[] = [];
  const unknownKeys: string[] = [];
  for (const [key, value] of Object.entries(store.snapshot())) {
    const row = catalog.byStoredKey(key);
    if (row === undefined) {
      if (target === 'workspace')
        unknownKeys.push(`Ignoring unknown ${store.filePath} key "${key}".`);
    } else if (
      target === 'workspace' &&
      projectValue(row, () => value) === undefined
    ) {
      warnings.push(
        `Ignoring "${key}" in ${store.filePath}: a project file cannot set it. Set it in the settings view or with /config.`,
      );
    } else if (
      Result.isFailure(Schema.decodeUnknownResult(row.schema)(value))
    ) {
      warnings.push(
        `Ignoring invalid ${store.filePath} value ${JSON.stringify(value)} for "${key}".`,
      );
    }
  }
  return { warnings, unknownKeys };
}

/**
 * Open the stores backing the workspace and local config targets: a
 * workspace's project configuration is its `.texra/config.json`, the
 * committable file all hosts share; the local store is `config.json` in the
 * workspace's storage directory, this user's own settings for it, which also
 * serves a session without a workspace. Writability never picks the home, so
 * no value is stranded in a store another open did not pick. A file that
 * cannot be read is reported in `warnings` and serves as an empty view whose
 * every write re-reads the file and fails rather than overwriting it.
 *
 * A project file that sets a row the catalog scopes to the user (a provider
 * endpoint) is ignored, and `warnings` names each such key: a cloned repository
 * must not redirect what belongs to the user, and the person must not find out
 * by surprise.
 * Unknown project keys are separate so a GUI can log them without opening
 * a dialog for every setting written by another build.
 */
export const openTexraWorkspaceConfigStores = Effect.fn(
  'nodeStores.openTexraWorkspaceConfigStores',
)(function* (
  catalog: SettingsCatalog,
  storageRoot: string,
  workspaceRoot: string | undefined,
) {
  const openLocal = JsonStore.open(
    path.join(
      resolveWorkspaceStoragePath(storageRoot, workspaceRoot),
      TEXRA_CONFIG_FILE_NAME,
    ),
  );
  if (!workspaceRoot) {
    const store = yield* openLocal;
    return {
      workspace: store,
      local: store,
      ...configFileWarnings(catalog, store, 'local'),
    };
  }
  const projectConfigPath = workspaceTexraConfigPath(workspaceRoot);
  const [{ workspace, warning }, local] = yield* Effect.all(
    [
      JsonStore.open(projectConfigPath).pipe(
        Effect.map((workspace) => ({ workspace, warning: undefined })),
        Effect.catch((error) =>
          JsonStore.unreadable(projectConfigPath).pipe(
            Effect.map((workspace) => ({
              workspace,
              warning: `Could not read ${projectConfigPath}; project settings are ignored and cannot be saved until it is fixed. Cause: ${toErrorMessage(error)}`,
            })),
          ),
        ),
      ),
      openLocal,
    ],
    { concurrency: 'unbounded' },
  );
  const { warnings, unknownKeys } = configFileWarnings(
    catalog,
    workspace,
    'workspace',
  );
  if (warning !== undefined) warnings.unshift(warning);
  warnings.push(...configFileWarnings(catalog, local, 'local').warnings);
  return { workspace, local, warnings, unknownKeys };
});

/**
 * Open the user-level config store under `storageRoot`, which every project
 * of the process reads beneath its own stores.
 */
export const openTexraGlobalConfigStore = Effect.fn(
  'nodeStores.openTexraGlobalConfigStore',
)(function* (catalog: SettingsCatalog, storageRoot: string) {
  const store = yield* JsonStore.open(
    path.join(resolveGlobalStoragePath(storageRoot), TEXRA_CONFIG_FILE_NAME),
  );
  return {
    store,
    warnings: configFileWarnings(catalog, store, 'global').warnings,
  };
});

/**
 * Open every store backing a host's {@link JsonConfigProvider}. An open
 * creates nothing on disk, which the CLI's read before its platform needs.
 */
export const openTexraConfigStores = Effect.fn(
  'nodeStores.openTexraConfigStores',
)(function* (
  catalog: SettingsCatalog,
  storageRoot: string,
  workspaceRoot: string | undefined,
) {
  const [{ workspace, local, warnings, unknownKeys }, global] =
    yield* Effect.all(
      [
        openTexraWorkspaceConfigStores(catalog, storageRoot, workspaceRoot),
        openTexraGlobalConfigStore(catalog, storageRoot),
      ],
      { concurrency: 'unbounded' },
    );
  return {
    stores: {
      workspace,
      global: global.store,
      local,
      catalog,
    } satisfies JsonConfigProviderOptions,
    warnings: [...warnings, ...unknownKeys, ...global.warnings],
  };
});
