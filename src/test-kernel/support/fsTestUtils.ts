/**
 * Shared filesystem assertions, error factories and platform layers for
 * suites exercising real-filesystem behavior.
 */

// Node imports
import { stat } from 'node:fs/promises';

// Third-party imports
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import * as NodePath from '@effect/platform-node/NodePath';
import { Effect, Layer } from 'effect';

// Local imports
import { globalDatabaseLayer } from '@controllers/session/globalDatabaseLayer';
import { nodeStore } from '@platform/defaults/nodeStore';
import { GlobalValues } from '@platform/processRuntime';
import { GlobalDatabase } from '@shared/session/database';
import { AppNamespace } from '@utils/system/appNamespace';

import { nodeSpawnerLayer } from './childProcessTestLayer';

/**
 * The `FileSystem`, `Path`, `ChildProcessSpawner`, `StoreDriver` and
 * `AppNamespace` services
 * `processLayer` provides once per process, for a suite that runs a
 * real-filesystem or child-process program on `it.effect`'s own runtime
 * rather than the installed one. The spawner is the harness's lazy one.
 */
export const nodePlatformLayer = Layer.mergeAll(
  NodeFileSystem.layer,
  NodePath.layer,
  nodeSpawnerLayer,
  nodeStore,
  // TeXRA's namespace, as its hosts' catalog gives it: the stores a suite
  // opens by hand use the same namespace as the fixtures.
  Layer.succeed(AppNamespace)('texra'),
);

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
