/**
 * Workspace helpers shared by every Node host: one canonical physical root
 * per workspace, symlink-aware workspace-relative paths, and the
 * environment a workspace's work sees (its `.env` over the process's).
 */
import * as path from 'node:path';

import { Context, Effect, Record as EffectRecord, String as Str } from 'effect';

import { relativeWithin } from '@utils/core/pathCore';
import { canonicalizePath } from '@utils/files/canonicalPath';
import { meansUnreadable } from '@utils/files/fsEntryExists';
import { envNameKey } from '@utils/system/platformPaths';

/**
 * Resolve one physical workspace identity for storage and host adapters.
 * Missing trailing segments keep their spelling (see `canonicalizePath`). A
 * permission error is tolerated on purpose: a workspace under an unreadable
 * ancestor still opens, keyed by its resolved spelling. Every other failure
 * propagates.
 */
export function canonicalizeWorkspaceRoot(workspaceRoot: string): string {
  let canonical: string;
  try {
    canonical = canonicalizePath(workspaceRoot);
  } catch (error) {
    if (!meansUnreadable(error)) throw error;
    canonical = path.resolve(workspaceRoot);
  }
  return /^[a-z]:[\\/]/.test(canonical) ? Str.capitalize(canonical) : canonical;
}

/**
 * The path of `filePath` relative to `root`, following symlinks on either
 * side, or `undefined` when it resolves outside `root`. The caller decides
 * what an outside path becomes.
 */
export function relativeToRoot(
  root: string,
  filePath: string,
): string | undefined {
  return (
    relativeWithin(path.resolve(root), path.resolve(filePath)) ??
    relativeWithin(
      canonicalizeWorkspaceRoot(root),
      canonicalizeWorkspaceRoot(filePath),
    )
  );
}

/**
 * Returns once this process's environment is the person's: at once, unless
 * the app is still reading it from their login shell. A run's launch and a
 * dependency probe wait for it, since the PATH and the keys they would find
 * earlier are not the person's; opening and reading a project does not.
 */
export const MachineEnvironmentReady = Context.Reference<Effect.Effect<void>>(
  '@texra-ai/worldline/MachineEnvironmentReady',
  { defaultValue: () => Effect.void },
);

/**
 * The variables of the project the work belongs to, from its `.env` file,
 * served over this process's own environment by
 * `workspaceEnvironmentLayer` (`nodePlatform`): to each run as it launches, and to a
 * single-project host's own reads. One process (the service) holds many
 * projects without merging any of them into `process.env`. Empty elsewhere.
 */
export const ProjectEnvironment = Context.Reference<
  Readonly<Record<string, string>>
>('@texra-ai/worldline/ProjectEnvironment', { defaultValue: () => ({}) });

/** The environment the work in hand sees: this process's, with its
 *  project's `.env` variables over it. */
export const environment: Effect.Effect<
  Readonly<Record<string, string | undefined>>
> = Effect.gen(function* () {
  const project = yield* ProjectEnvironment;
  // On Windows the project's `PATH` replaces the process's `Path` rather
  // than standing beside it.
  const named = new Set(Object.keys(project).map(envNameKey));
  return {
    ...EffectRecord.filter(
      process.env,
      (_, name) => !named.has(envNameKey(name)),
    ),
    ...project,
  };
});
