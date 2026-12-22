/** The default Node platform of an SDK embedder: process-local, no secrets. */
import * as path from 'node:path';
import process from 'node:process';

import { Effect } from 'effect';

// Local imports - types
import { SecretsFailed } from '@texra-ai/llm';
import type { CredentialStore } from '@texra-ai/llm';

// Local imports - platform defaults
import { MemoryConfigProvider } from '@platform/defaults/memoryConfigProvider';
import { nodeWorkspaceRoots } from '@platform/defaults/nodeHost';
import {
  settingsCatalog,
  type SettingsCatalog,
} from '@shared/state/stateSettings';
import { canonicalizeWorkspaceRoot } from '@utils/system/nodeWorkspace';

import type { AgentPlatform } from '../agentPlatform';

/** Filesystem locations used by the default Node platform. */
export interface NodePlatformOptions {
  readonly workspaceDir?: string;
  /**
   * The directory this platform stores run history, checkpoints and its
   * application state under, and reads the user's own files from: its
   * `mcp.json`, the `AGENTS.md` every workspace's runs follow beside the
   * workspace's own, and, given skill sources, the skills under its
   * `skills/`. Required: the
   * package never falls back to a per-user default directory.
   */
  readonly storageDir: string;
  /** The catalog the platform's config resolves against (`settingsCatalog`);
   *  absent, the harness's rows alone, under the `harness` namespace. */
  readonly settings?: SettingsCatalog;
}

const unpersisted = () =>
  Effect.fail(
    new SecretsFailed({
      message: 'The default Node platform does not persist secrets.',
    }),
  );

/** Holds nothing; an API key comes from its env var via `apiKey`. */
const unpersistedSecrets: CredentialStore = {
  get: () => Effect.undefined,
  set: unpersisted,
  delete: unpersisted,
  listStoredKeys: () => Effect.succeed([]),
};

/**
 * Construct the Node services required by the agent package: the process
 * platform plus the workspace roots of `workspaceDir`.
 *
 * Configuration is process-local, while run history and application state use
 * the ordinary Node storage layout.
 */
export function nodePlatform(options: NodePlatformOptions): AgentPlatform {
  return {
    secrets: unpersistedSecrets,
    roots: nodeWorkspaceRoots({
      // Canonical: the storage directory and `roots.workspace` both key on
      // the physical root, as every other host's do.
      workspaceRoot: canonicalizeWorkspaceRoot(
        options.workspaceDir ?? process.cwd(),
      ),
      // Absolute: a relative directory read again after the process changes
      // its working directory would name a second store.
      storageRoot: path.resolve(options.storageDir),
      // Process-local configuration: an embedder's settings must not be read
      // from, or written to, the user's `.texra/config.json`.
      config: new MemoryConfigProvider(
        options.settings ?? settingsCatalog({ namespace: 'harness', rows: [] }),
      ),
    }),
  };
}
