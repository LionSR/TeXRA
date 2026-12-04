/**
 * Shared filesystem assertions, error factories and platform layers for
 * suites exercising real-filesystem behavior.
 */

// Node imports
import { existsSync, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';

// Third-party imports
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import * as NodePath from '@effect/platform-node/NodePath';
import { Effect, type FileSystem, Layer, type Path } from 'effect';

// Local imports
import { globalDatabaseLayer } from '@controllers/session/globalDatabaseLayer';
import {
  GlobalStorageFs,
  globalStorageFsLayer,
  sessionFsLayer,
  type StorageFs,
  type WorkspaceFs,
} from '@platform/rootedFs';
import { GlobalValues } from '@platform/processRuntime';
import { GlobalDatabase } from '@shared/session/database';
import type { RootedFileSystem } from '@utils/files/rootedFileSystem';
import { AppNamespace } from '@utils/system/appNamespace';

import { nodeSpawnerLayer } from './childProcessTestLayer';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

/**
 * The `FileSystem`, `Path`, `ChildProcessSpawner` and `AppNamespace` services
 * `processLayer` provides once per process, for a suite that runs a
 * real-filesystem or child-process program on `it.effect`'s own runtime
 * rather than the installed one. The spawner is the harness's lazy one.
 */
export const nodePlatformLayer = Layer.mergeAll(
  NodeFileSystem.layer,
  NodePath.layer,
  nodeSpawnerLayer,
  // TeXRA's namespace, as its hosts' catalog gives it: the stores a suite
  // opens by hand are `texra.project-v1.db`, the file the fixtures hold.
  Layer.succeed(AppNamespace)('texra'),
);

/**
 * The session's rooted filesystems over real temp roots, together with the
 * Node `FileSystem` and `Path` beneath them — what a suite running a
 * `WorkspaceFs` / `StorageFs` consumer on `it.effect`'s own runtime provides,
 * including one that reads a selection outside the roots through the
 * process `FileSystem`.
 */
export function rootedFsLayer(roots: {
  readonly workspace: string | undefined;
  readonly storage: string;
  readonly globalStorage: string;
}): Layer.Layer<
  | WorkspaceFs
  | StorageFs
  | GlobalStorageFs
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner
> {
  return Layer.provideMerge(
    Layer.merge(
      sessionFsLayer(roots),
      globalStorageFsLayer(roots.globalStorage),
    ),
    nodePlatformLayer,
  );
}

/** A file's lines, none when it is absent. Trailing whitespace is dropped:
 *  cmd.exe's `echo text >> file` writes `text \r\n`. */
export const linesOf = (file: string): string[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .split('\n')
        .map((line) => line.trimEnd())
        .filter(Boolean)
    : [];

/**
 * Whether `path` exists on disk. Non-ENOENT stat failures (permissions,
 * I/O) propagate — a path that cannot be inspected is not "absent".
 */
export async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return false;
    throw error;
  }
}

/**
 * A `GlobalStorageFs` no program under test reaches: a suite whose fake host
 * answers `hostResources.custom()` from a directory of its own still names
 * the service in its requirements, and this satisfies that type without
 * standing up a root nothing reads.
 */
export function unusedGlobalStorageFs(): Layer.Layer<GlobalStorageFs> {
  // cast: no program under test reads the service, so it holds nothing.
  return Layer.succeed(GlobalStorageFs)({} as RootedFileSystem);
}

/** Builds an `Error` carrying an errno-style `code` (e.g. 'ENOENT'). */
export function errnoError(
  code: string,
  message = code,
): NodeJS.ErrnoException {
  return Object.assign(new Error(message), { code });
}

/** The process's `GlobalValues` over the global database of `storage`, as
 *  `processLayer` serves them, for a suite that opens a real global root. */
export const globalValuesOver = (
  storage: string,
): Layer.Layer<GlobalValues | GlobalDatabase> =>
  Layer.provideMerge(
    Layer.effect(
      GlobalValues,
      Effect.map(GlobalDatabase, (opened) => opened.values),
    ),
    globalDatabaseLayer(storage).pipe(
      Layer.provide(nodePlatformLayer),
      Layer.orDie,
    ),
  );
