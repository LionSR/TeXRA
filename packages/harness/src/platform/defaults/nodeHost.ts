/**
 * Node host composition helper: every Node host (a CLI runtime, a desktop
 * main process, an editor extension host, the SDK's default platform) names a
 * workspace's roots here, so the storage paths and the config-provider choice
 * cannot drift. Each host still installs its process runtime in its own
 * composition root and opens its config stores where it reads them.
 */

// Local file imports
import type { ConfigProvider } from '@shared/config/settings';
import { JsonConfigProvider } from './jsonConfigProvider';
import {
  resolveGlobalStoragePath,
  resolveWorkspaceStoragePath,
} from './workspaceStorage';
import type { ProjectMachine, WorkspaceRoots } from '../workspaceRoots';
import type { JsonConfigProviderOptions } from './jsonConfigProvider';

/** What a Node host names to compose one workspace folder's roots. */
export interface NodeWorkspaceRootsInit {
  /** The canonical workspace root (`canonicalizeWorkspaceRoot`), decided by
   *  the host where it reads it; undefined when no folder is open. */
  readonly workspaceRoot: string | undefined;
  /** The machine that folder is on, when not this one; `workspaceRoot` is
   *  then its path there. */
  readonly machine?: ProjectMachine;
  /** The storage root this process opened (`WorkspaceRoots.storageRoot`). */
  readonly storageRoot: string;
  /** The workspace, local and global config stores to build the file-backed
   *  provider from, or a provider already built (the CLI's, opened by its
   *  startup read, or an embedder's in-memory one). */
  readonly config: JsonConfigProviderOptions | ConfigProvider;
}

/**
 * The `WorkspaceRoots` of one workspace folder: its pinned storage path
 * under the storage root and its config provider. It opens nothing: a
 * project's store opens with its session.
 */
export function nodeWorkspaceRoots({
  workspaceRoot,
  machine,
  storageRoot,
  config,
}: NodeWorkspaceRootsInit): WorkspaceRoots {
  return {
    workspace: workspaceRoot,
    ...(machine && { machine }),
    storageRoot,
    storage: resolveWorkspaceStoragePath(
      storageRoot,
      workspaceRoot,
      machine?.id,
    ),
    globalStorage: resolveGlobalStoragePath(storageRoot),
    config: 'workspace' in config ? new JsonConfigProvider(config) : config,
  };
}
