import * as path from 'node:path';

import { Effect, Predicate } from 'effect';

import type { AgentConfig, RunId, RunWorkspaceFile } from '@shared/schemas';
import { normalizeFilePath } from '@utils/core/pathBasics';
import { isStrictlyWithin } from '@utils/core/pathCore';
import { entryMetadataAt } from '@utils/files/fsDurability';
import { meansAbsent } from '@utils/files/fsEntryExists';

import { getRunRecords } from './runOwnership';

/** What a run's workspace files are read from: its record, whose working
 *  directory they resolve under (an agent's config or a program's or
 *  background run's record alike), and the paths its finished calls
 *  edited. */
export const readRecordedWorkspaceFiles = (runId: RunId) => {
  const records = getRunRecords(runId);
  return Effect.all([records.readRunRecord(), records.readWorkspaceFiles()], {
    concurrency: 2,
  });
};

export function resolveRunWorkspaceFilePath(
  config: Pick<AgentConfig, 'workingDirectory'> | null,
  filePath: string,
): { readonly absolutePath: string; readonly path: string } | undefined {
  const workspaceRoot = config?.workingDirectory?.trim();
  const cleanedPath = filePath.trim();
  if (!workspaceRoot || !cleanedPath) return undefined;

  const absoluteRoot = path.resolve(workspaceRoot);
  const absolutePath = path.isAbsolute(cleanedPath)
    ? path.normalize(cleanedPath)
    : path.resolve(absoluteRoot, cleanedPath);
  const relativePath = path.relative(absoluteRoot, absolutePath);
  if (!isStrictlyWithin(absoluteRoot, absolutePath)) {
    return undefined;
  }

  return {
    absolutePath,
    path: normalizeFilePath(relativePath),
  };
}

export const listRunWorkspaceFiles = Effect.fn('storage.listRunWorkspaceFiles')(
  function* (
    config: Pick<AgentConfig, 'workingDirectory'> | null,
    filePaths: readonly string[],
  ) {
    const resolvedByPath = new Map<
      string,
      { readonly absolutePath: string; readonly path: string }
    >();
    for (const filePath of filePaths) {
      const resolved = resolveRunWorkspaceFilePath(config, filePath);
      if (resolved && !resolvedByPath.has(resolved.path))
        resolvedByPath.set(resolved.path, resolved);
    }

    // A path recorded for the run that is no longer there — or whose parent
    // is not a directory any more — is simply not listed; every other failure
    // propagates, so an unreadable entry is never reported as a missing one.
    const entries = yield* Effect.forEach(
      resolvedByPath.values(),
      (resolved) =>
        entryMetadataAt(resolved.absolutePath).pipe(
          Effect.map((entry): RunWorkspaceFile => ({
            path: resolved.path,
            size: entry.size,
            isDirectory: entry.type === 'Directory',
          })),
          Effect.catchIf(meansAbsent, () => Effect.undefined),
        ),
      { concurrency: 8 },
    );
    const files = entries.filter(Predicate.isNotUndefined);
    return files.toSorted((a, b) => a.path.localeCompare(b.path));
  },
);
