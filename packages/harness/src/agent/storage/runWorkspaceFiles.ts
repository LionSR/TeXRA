import * as path from 'node:path';

import { Effect, FileSystem, Order, Predicate } from 'effect';

import { SessionRoots } from '@platform/workspaceRoots';
import type { RunId, RunFileEntry } from '@shared/schemas';
import { relativeWithin } from '@utils/core/pathCore';
import { nodeFileServices } from '@utils/files/fsDurability';
import { meansAbsent } from '@utils/files/fsEntryExists';

import { SessionLog } from '@shared/session/runHistory';
import type { RunRows } from '@shared/session/runRowsShape';

/** What a run's workspace files are read from: the directory they resolve
 *  under, the working directory its record names (an agent's config or a
 *  program's or background run's record alike) or else the session's
 *  workspace folder, and the paths its finished calls edited. */
export const readRecordedWorkspaceFiles = Effect.fn(
  'storage.readRecordedWorkspaceFiles',
)(function* (runId: RunId, facts: RunRows | null) {
  const paths = yield* (yield* SessionLog).workspaceFiles(runId);
  const root =
    (facts?.start && facts.launch?.config.workingDirectory?.trim()) ||
    (yield* SessionRoots).workspace;
  return [root, paths] as const;
});

export function resolveRunWorkspaceFilePath(
  root: string | undefined,
  filePath: string,
): { readonly absolutePath: string; readonly path: string } | undefined {
  const workspaceRoot = root?.trim();
  const cleanedPath = filePath.trim();
  if (!workspaceRoot || !cleanedPath) return undefined;

  const absoluteRoot = path.resolve(workspaceRoot);
  const absolutePath = path.isAbsolute(cleanedPath)
    ? path.normalize(cleanedPath)
    : path.resolve(absoluteRoot, cleanedPath);
  const relativePath = relativeWithin(absoluteRoot, absolutePath);
  return relativePath ? { absolutePath, path: relativePath } : undefined;
}

export const listRunWorkspaceFiles = Effect.fn('storage.listRunWorkspaceFiles')(
  function* (root: string | undefined, filePaths: readonly string[]) {
    const resolvedByPath = new Map<
      string,
      { readonly absolutePath: string; readonly path: string }
    >();
    for (const filePath of filePaths) {
      const resolved = resolveRunWorkspaceFilePath(root, filePath);
      if (resolved && !resolvedByPath.has(resolved.path))
        resolvedByPath.set(resolved.path, resolved);
    }

    // A path recorded for the run that is no longer there — or whose parent
    // is not a directory any more — is simply not listed; every other failure
    // propagates, so an unreadable entry is never reported as a missing one.
    // A link that resolves reports its target's type and size; a dangling or
    // circular one (ELOOP) has no target to describe and reports itself.
    const fs = yield* FileSystem.FileSystem;
    const entries = yield* Effect.forEach(
      resolvedByPath.values(),
      (resolved) =>
        fs.lstat(resolved.absolutePath).pipe(
          Effect.flatMap((link) =>
            link.type === 'SymbolicLink'
              ? fs.stat(resolved.absolutePath).pipe(
                  Effect.catchIf(
                    (error) =>
                      meansAbsent(error) ||
                      (Predicate.hasProperty(error.reason.cause, 'code') &&
                        error.reason.cause.code === 'ELOOP'),
                    () => Effect.succeed(link),
                  ),
                )
              : Effect.succeed(link),
          ),
          Effect.map((entry): RunFileEntry => ({
            path: resolved.path,
            size: Number(entry.size),
            isDirectory: entry.type === 'Directory',
          })),
          Effect.catchIf(meansAbsent, () => Effect.undefined),
        ),
      { concurrency: 8 },
    );
    const files = entries.filter(Predicate.isNotUndefined);
    return files.toSorted(Order.mapInput(Order.String, (file) => file.path));
  },
  Effect.provide(nodeFileServices),
);
