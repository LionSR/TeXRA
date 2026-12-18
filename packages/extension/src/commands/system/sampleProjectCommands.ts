// Standard library imports
import * as path from 'node:path';

// Third-party imports
import { Cause, Effect, FileSystem, Schema, type PlatformError } from 'effect';
import * as vscode from 'vscode';

// Local imports - fs
import { pathExists } from '@texra-ai/worldline/node';
import { withLogChannel, WorkspaceFs } from '@texra-ai/worldline/plugins';
import { executeVscodeCommand } from '@frontend/system/commandUtils';
import {
  showLoggedErrorMessage,
  showLoggedInfoMessage,
  showLoggedMessage,
} from '@frontend/ui/errorHandlingUtils';
import { selectFolder } from '@frontend/ui/dialogs';
import { openFileInEditor } from '@frontend/vscode/vscodeEditor';
import { ResourcesRoot } from '@texra/hosts/resourcesRoot';
import type { ProcessServices } from '@texra-ai/worldline/host';

const CHANNEL = 'SampleProjectCommands';

/** The folder the sample is created as, under the chosen parent or the
 *  open project. */
const SAMPLE_FOLDER = 'texra-sample';

/** The process serves no packaged resources, so there is no bundled sample
 *  to copy. */
class SampleProjectUnavailable extends Schema.TaggedError<SampleProjectUnavailable>()(
  'SampleProjectUnavailable',
  { message: Schema.String },
) {}

/** The bundled sample the extension ships, in its packaged resources. */
const sampleSource = Effect.gen(function* () {
  const resourcesRoot = yield* ResourcesRoot;
  if (resourcesRoot === undefined)
    return yield* new SampleProjectUnavailable({
      message:
        'TeXRA resources are not available in this window, so the bundled sample cannot be copied.',
    });
  return path.join(resourcesRoot, 'examples');
});

/** Both entries report a failed creation the same way. */
const reportFailure = (err: unknown) =>
  showLoggedErrorMessage('Failed to create sample project', err);

/**
 * No-workspace variant for the welcome view: ask where to put the sample,
 * copy it there, and open the folder (which reloads the window into full
 * activation, so the regular onboarding takes over). Must not touch a
 * session — the no-workspace activation path returns before one exists.
 */
export const createSampleProjectWithoutWorkspace: () => Effect.Effect<
  void,
  never,
  FileSystem.FileSystem
> = Effect.fn('createSampleProjectWithoutWorkspace')(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const parentPath = yield* selectFolder({
      openLabel: 'Create sample project here',
      title: 'Choose where to create the TeXRA sample project',
    });
    if (!parentPath) {
      return;
    }

    const dest = path.join(parentPath, SAMPLE_FOLDER);
    if (yield* pathExists(fs, dest)) {
      yield* showLoggedInfoMessage(
        `A ${SAMPLE_FOLDER} folder already exists there — opening it.`,
      );
    } else {
      yield* fs.copy(yield* sampleSource, dest);
    }
    yield* executeVscodeCommand('vscode.openFolder', vscode.Uri.file(dest), {
      forceNewWindow: false,
    });
  },
  Effect.catch(
    (error: PlatformError.PlatformError | SampleProjectUnavailable | Error) =>
      reportFailure(error),
  ),
  withLogChannel(CHANNEL),
);

/**
 * Copy the bundled sample into the session's workspace and open its
 * README. Every workspace path is named and checked by the session's
 * workspace view; the bundled source lives in the extension, outside every
 * session root, so the tree copy runs at the two absolute paths.
 */
export const createSampleProject: () => Effect.Effect<
  void,
  never,
  ProcessServices | WorkspaceFs
> = Effect.fn('createSampleProject')(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const workspaceFs = yield* WorkspaceFs;
    if (!workspaceFs.root) {
      yield* showLoggedMessage(
        'Open a project folder to create the sample project.',
      );
      return;
    }

    if (yield* workspaceFs.exists(SAMPLE_FOLDER)) {
      yield* showLoggedInfoMessage(
        'Sample project already exists in this project.',
      );
      return;
    }

    const destPath = yield* workspaceFs.resolve(SAMPLE_FOLDER);

    yield* workspaceFs.makeDirectory(SAMPLE_FOLDER, { recursive: true });
    yield* fs.copy(yield* sampleSource, destPath, { overwrite: true });

    yield* showLoggedInfoMessage('Created TeXRA sample project.');

    const readmeRelativePath = path.join(SAMPLE_FOLDER, 'README.md');
    if (yield* workspaceFs.exists(readmeRelativePath)) {
      yield* openFileInEditor(path.join(destPath, 'README.md'));
    }
    // One terminal boundary for the whole creation: a failed workspace read,
    // a failed tree copy and a failed editor open are reported alike.
  },
  Effect.catchCause((cause) => reportFailure(Cause.squash(cause))),
  withLogChannel(CHANNEL),
);
