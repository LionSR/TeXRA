// Node imports
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import { Effect, FileSystem } from 'effect';
import { afterEach } from 'vitest';

// Reaches no host: a suite that imports only this stays in the pure tier.

/**
 * Creates a fresh temp directory and records it on `tempDirs` for later
 * cleanup by `useTempDirs`.
 *
 * Resolves the realpath so the returned path is canonical: on Windows CI the
 * 8.3 short-name form of the temp dir (`RUNNER~1`) differs from the resolved
 * long form (`runneradmin`), while on macOS the temporary root may traverse
 * the `/tmp` to `/private/tmp` symlink. Production code that resolves either
 * path would otherwise produce a path that never equals the one returned here.
 */
export async function makeTempDir(
  prefix: string,
  tempDirs: string[],
): Promise<string> {
  const tempDir = await realpath(await mkdtemp(path.join(os.tmpdir(), prefix)));
  tempDirs.push(tempDir);
  return tempDir;
}

/**
 * Returns a `tempDirs` registry for `makeTempDir` and registers the `afterEach` that empties it — the declaration form of the
 * registry-plus-cleanup-hook pair every suite used to hand-write. Call it once
 * at module scope, or inside a `describe` when the registry is suite-local.
 */
export function useTempDirs(): string[] {
  const tempDirs: string[] = [];
  afterEach(async () => {
    await cleanupTempDirs(tempDirs);
  });
  return tempDirs;
}

/**
 * Removes every directory recorded by `makeTempDir` (or pushed
 * manually), then clears the list. A session over one of them is closed
 * first by the scope that opened it: a test's own scope (`TestSession.open`,
 * `isolatedTestSession`) closes before its hooks run.
 */
async function cleanupTempDirs(tempDirs: string[]): Promise<void> {
  const uniqueDirs = [...new Set(tempDirs.splice(0))];
  await Promise.all(
    uniqueDirs.map((dir) => rm(dir, { recursive: true, force: true })),
  );
}

/** A real temporary directory, canonical as `makeTempDir`'s, owned for the
 *  duration of an Effect test operation. */
export function withTempDirEffect<A, E, R>(
  prefix: string,
  run: (directory: string) => Effect.Effect<A, E, R>,
) {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix }));
  }).pipe(
    Effect.provide(NodeFileSystem.layer),
    Effect.orDie,
    Effect.flatMap(run),
    Effect.scoped,
  );
}
