/**
 * Node host composition helper: every Node host (a CLI runtime, a desktop
 * main process, an editor extension host) opens a workspace's roots here, so
 * the storage path, the state stores and the config-provider choice cannot
 * drift. Each host still installs its process runtime in its own composition
 * root and opens its config stores where it reads them. A plugin's language
 * server adapter is not here: each Node root hands its layer to
 * `processLayer`. The SDK's default platform writes its in-memory roots
 * itself (`nodePlatform.ts`).
 */

// Third-party imports
import { Effect, type Scope } from 'effect';

// Local file imports
import { AppState } from '@platform/interfaces';
import { StateStores } from '@platform/processRuntime';
import type { ConfigProvider, StateStore } from '@shared/config/settings';
import type { DatabaseOpenFailed } from '@shared/session/database';
import { JsonConfigProvider } from './jsonConfigProvider';
import {
  resolveGlobalStoragePath,
  resolveWorkspaceStoragePath,
} from './workspaceStorage';
import type { WorkspaceRoots } from '../workspaceRoots';
import type { JsonConfigProviderOptions } from './jsonConfigProvider';

/** What a Node host names to open one workspace folder's roots. */
export interface NodeWorkspaceRootsInit {
  /** The canonical workspace root (`canonicalizeWorkspaceRoot`), decided by
   *  the host where it reads it; undefined when no folder is open. */
  readonly workspaceRoot: string | undefined;
  /** The storage root this process opened (`WorkspaceRoots.storageRoot`). */
  readonly storageRoot: string;
  /** The workspace, local and global config stores to build the file-backed
   *  provider from, or the provider a host already built from them (the
   *  CLI's, opened by its startup read). */
  readonly config: JsonConfigProviderOptions | ConfigProvider;
  /** The project's state store when another process holds it (a background
   *  service the host is a client of); absent, the project's own store opens
   *  in the caller's scope. */
  readonly workspaceState?: StateStore;
}

/**
 * Open the `WorkspaceRoots` for one workspace folder: its pinned storage
 * path under the storage root, the file-backed config provider, the
 * project's state store (held for the caller's scope, opened by the
 * process's `StateStores`), the repository's settings and the process's
 * application state (`AppState`). Every host (and the desktop, once per
 * open project) opens its roots here.
 */
export const openNodeWorkspaceRoots: (
  init: NodeWorkspaceRootsInit,
) => Effect.Effect<
  WorkspaceRoots,
  DatabaseOpenFailed,
  Scope.Scope | StateStores | AppState
> = Effect.fn('openNodeWorkspaceRoots')(function* (
  init: NodeWorkspaceRootsInit,
) {
  const { workspaceRoot, storageRoot } = init;
  const stateStores = yield* StateStores;
  const storage = resolveWorkspaceStoragePath(storageRoot, workspaceRoot);
  // Only the commit author settings need Git. Resolve the repository on
  // their first use, once for all readers of these roots.
  const repo = yield* Effect.cached(stateStores.repo(storage, workspaceRoot));
  return {
    workspace: workspaceRoot,
    storageRoot,
    storage,
    globalStorage: resolveGlobalStoragePath(storageRoot),
    config:
      'workspace' in init.config
        ? new JsonConfigProvider(init.config)
        : init.config,
    workspaceState:
      init.workspaceState ??
      (yield* stateStores.project(storage, workspaceRoot)),
    repoState: {
      get: (key) => Effect.flatMap(repo, (store) => store.get(key)),
      update: (key, value) =>
        Effect.flatMap(repo, (store) => store.update(key, value)),
      modify: (keys, change) =>
        Effect.flatMap(repo, (store) => store.modify(keys, change)),
    },
    globalState: yield* AppState,
  };
});
