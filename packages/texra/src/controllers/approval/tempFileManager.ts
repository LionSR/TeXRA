/**
 * Staged copies for a tool edit's preview.
 *
 * Desktop and Extension both materialize the original and proposed file
 * contents on disk so a host-specific diff view (Electron IPC, vscode.diff)
 * can read them. Each request gets its own temp directory, which this module
 * creates, fills and removes; a host only shows and closes its view.
 *
 * The diff editor reads these files itself, so the host stages the caller's
 * raw bytes through the `FileSystem` service its run provides; the approval
 * controller runs the resulting Effect on its fiber.
 */

import * as path from 'node:path';

import { Effect, FileSystem } from 'effect';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import { removeBestEffort } from '@texra/common/files/removeBestEffort';
import { hostFailed } from '@texra/controllers/session/hostCallFailure';
import type { HostFailed } from '@texra/hosts/uiHosts';

const CHANNEL = 'approval.tempFiles';

/** Write one staged diff side; a failure is the host's, named by the side,
 *  like the directory the host created for it. */
const writeSide = (
  fs: FileSystem.FileSystem,
  side: 'original' | 'proposed',
  filePath: string,
  content: string,
): Effect.Effect<void, HostFailed> =>
  fs
    .writeFileString(filePath, content)
    .pipe(
      Effect.mapError((cause) => hostFailed(`approval.write.${side}`, cause)),
    );

export interface ApprovalTempFiles {
  readonly originalPath: string;
  readonly proposedPath: string;
  /** Removes the request's temp directory with both copies. Best effort: a failure is
   *  logged at warn, and a directory already gone counts as removed. */
  readonly cleanup: Effect.Effect<void>;
}

interface ApprovalFileContents {
  /** Seeds the file extension shown in the diff view; not a write target. */
  readonly path: string;
  readonly originalContent: string;
  readonly proposedContent: string;
}

/** Stage both sides of `request` in a fresh temp directory. */
export const stageApprovalFiles = Effect.fn('stageApprovalFiles')(function* (
  request: ApprovalFileContents,
): Effect.fn.Return<ApprovalTempFiles, HostFailed, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  const directory = yield* fs
    .makeTempDirectory({ prefix: 'texra-tool-edit-' })
    .pipe(
      Effect.mapError((cause) => hostFailed('approval.createTempDir', cause)),
    );
  const ext = path.extname(request.path) || '.txt';
  const originalPath = path.join(directory, `original${ext}`);
  const proposedPath = path.join(directory, `proposed${ext}`);
  const cleanup = removeBestEffort(
    fs,
    [directory],
    'tool-edit preview directory',
    { recursive: true },
  ).pipe(Effect.asVoid, withLogChannel(CHANNEL));
  // Both sides start together and the first failure fails the stage; a
  // staged pair nobody can read is not a partial success to salvage, and no
  // preview will own the directory, so it goes with the failure.
  yield* Effect.all(
    [
      writeSide(fs, 'original', originalPath, request.originalContent),
      writeSide(fs, 'proposed', proposedPath, request.proposedContent),
    ],
    { concurrency: 'unbounded' },
  ).pipe(Effect.onError(() => cleanup));

  return { originalPath, proposedPath, cleanup };
});
