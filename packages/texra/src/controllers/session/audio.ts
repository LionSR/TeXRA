import * as path from 'node:path';

import {
  Clock,
  Effect,
  FileSystem,
  PlatformError,
  Scope,
  Stream,
} from 'effect';
import * as ChildProcess from 'effect/process/ChildProcess';

import { withLogChannel, Settings } from '@texra-ai/worldline/plugins';
import {
  inheritedEnv,
  statIfPresent,
  pathExists,
} from '@texra-ai/worldline/node';
import { Rejected } from '@texra-ai/worldline/schemas';
import { draftFailure } from '@texra/controllers/session/hostCallFailure';
import { SOX_PATH_SETTING } from '@texra/shared/settings/texraSettings';
import {
  findCommand,
  type FoundCommand,
} from '@texra/utils/system/binaryResolver';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type {
  ChildProcessHandle,
  ChildProcessSpawner,
} from 'effect/process/ChildProcessSpawner';

const CHANNEL = 'AudioUtils';

/** Where a session's recordings live. */
export const recordingsDir = (roots: WorkspaceRoots): string =>
  path.join(roots.storage, 'recordings');

/** Resolve the sox executable command from config or auto-detection. */
const resolveSoxCommand = Effect.fnUntraced(function* (
  roots: WorkspaceRoots,
): Effect.fn.Return<
  FoundCommand | null,
  Rejected,
  FileSystem.FileSystem | ChildProcessSpawner
> {
  const configuredPath = Settings.get(roots.config, SOX_PATH_SETTING);
  if (configuredPath) {
    // A configured path that is relative or missing fails: recording with
    // whatever `sox` is on PATH is not what was configured.
    if (!path.isAbsolute(configuredPath)) {
      return yield* new Rejected({
        reason: `Path must be absolute: ${configuredPath}`,
      });
    }
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* pathExists(fs, configuredPath).pipe(
      draftFailure('Error in startRecording'),
    );
    if (!exists) {
      return yield* new Rejected({
        reason: `The configured SoX path does not exist: ${configuredPath}`,
      });
    }
    // sox is a binary, never a Perl script: the path is launched as it is.
    return { command: configuredPath, args: [], resolvedPath: configuredPath };
  }
  return yield* findCommand('sox');
});

/**
 * Start recording audio from the microphone under `roots`' storage: sox lives
 * exactly as long as the caller's scope, whose close is the whole stop:
 * SIGTERM so sox flushes the file, the spawner's SIGKILL for a wedged sox,
 * and a join on its exit, so the file is complete once the scope has closed.
 */
export const startRecording = Effect.fn('startRecording')(function* (
  roots: WorkspaceRoots,
): Effect.fn.Return<
  { readonly path: string; readonly handle: ChildProcessHandle },
  Rejected,
  FileSystem.FileSystem | ChildProcessSpawner | Scope.Scope
> {
  const soxCommand = yield* resolveSoxCommand(roots);
  if (!soxCommand) {
    return yield* new Rejected({
      reason: 'Dictation requires SoX. Install it, then try again.',
    });
  }
  const directory = recordingsDir(roots);
  yield* (yield* FileSystem.FileSystem)
    .makeDirectory(directory, { recursive: true })
    .pipe(draftFailure('Error in startRecording'));
  const absPath = path.join(
    directory,
    `record_${yield* Clock.currentTimeMillis}.wav`,
  );
  const soxArgs = [
    '--default-device',
    '--no-show-progress',
    '--rate',
    '16000',
    '--channels',
    '1',
    '--encoding',
    'signed-integer',
    '--bits',
    '16',
    '--type',
    'wav',
    absPath,
  ];
  yield* Effect.logInfo(
    `Starting audio recording with sox: ${soxCommand.resolvedPath} ${soxArgs.join(' ')}`,
  );

  const handle = yield* ChildProcess.make(
    soxCommand.command,
    [...soxCommand.args, ...soxArgs],
    {
      env: yield* inheritedEnv,
      extendEnv: false,
      stdin: 'ignore',
      stdout: 'ignore',
      detached: false,
    },
  ).pipe(draftFailure('Error in startRecording'));
  // sox's stderr, line by line, for as long as it runs; the caller's scope
  // ends it with the process.
  yield* Effect.forkScoped(
    handle.stderr.pipe(
      Stream.decodeText(),
      Stream.splitLines,
      Stream.runForEach((line) => Effect.logDebug(`Sox stderr: ${line}`)),
      Effect.catch((error: PlatformError.PlatformError) =>
        Effect.logDebug(`Sox stderr ended early: ${error.reason._tag}`),
      ),
    ),
  );
  return { path: absPath, handle };
}, withLogChannel(CHANNEL));

/** Validate the file a stopped take captured. */
export const validateRecordingFile = Effect.fn('validateRecordingFile')(
  function* (recordingPath: string) {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* statIfPresent(fs, recordingPath).pipe(
      draftFailure('Error in validateRecordingFile'),
    );
    if (info === undefined)
      return yield* new Rejected({ reason: 'Recording file not found' });
    if (Number(info.size) === 0)
      return yield* new Rejected({ reason: 'Recording file is empty' });
  },
  withLogChannel(CHANNEL),
);
