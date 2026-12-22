// Third-party imports
import * as path from 'node:path';

import { Effect, Option } from 'effect';
import * as vscode from 'vscode';

// Local imports
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { inputBox, vscodeUi } from '@frontend/hosts/VscodeUiHost';
import { quickPick } from '@frontend/ui/dialogs';
import {
  reportingFailure,
  showLoggedErrorMessage,
} from '@frontend/ui/errorHandlingUtils';
import { withVSCodeProgress } from '@frontend/ui/progress';
import { tokenCancelled } from '@frontend/vscode/vscodeEvents';
import {
  downloadArxivSource,
  arxivReferencesDir,
  validateArxivId,
  type ArxivDownloadDestination,
} from '@texra/latex/arxivProcessor';
import { LatexProgress } from '@texra/latex/progress';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type { ProcessServices } from '@texra-ai/worldline/host';
import { openDirectory } from '@progressView/openFile';

const CHANNEL = 'arXivCommands';

/**
 * Prompt for an arXiv ID and a destination, then download under a progress
 * notification that lives for exactly as long as the download.
 *
 * The prompts are the foreign edge; the download is a step of this program.
 * `reportingFailure` is the command's one terminal boundary: a typed failure
 * and a rejected prompt alike reach it as one error.
 */
export const downloadArXivSource: (
  roots: WorkspaceRoots,
) => Effect.Effect<void, never, ProcessServices> = Effect.fn(
  'downloadArXivSource',
)(
  function* (roots: WorkspaceRoots) {
    const arxivId = yield* inputBox({
      placeHolder: 'e.g., 2404.12175 or https://arxiv.org/abs/2404.12175',
      prompt: 'Enter arXiv ID or URL',
      validateInput: validateArxivId,
    });

    if (!arxivId) {
      return;
    }

    const destinationPick = yield* quickPick<
      vscode.QuickPickItem & { value: ArxivDownloadDestination }
    >(
      [
        {
          label: arxivReferencesDir(arxivId),
          value: 'references',
        },
        {
          label: 'Project root',
          value: 'root',
        },
      ],
      {
        placeHolder: 'Choose download destination',
        canPickMany: false,
      },
    );

    if (!destinationPick) {
      return;
    }

    const destination = destinationPick.value;

    const extractedPath = yield* withVSCodeProgress(
      {
        title: 'Downloading arXiv source…',
        cancellable: true,
      },
      (progress, token) =>
        Effect.raceFirst(
          downloadArxivSource(arxivId, { roots, destination }).pipe(
            Effect.provideService(LatexProgress, (message, increment) =>
              progress.report({ message, increment }),
            ),
            Effect.map(Option.some),
          ),
          // Cancel interrupts the download, whose finalizers remove the
          // staging directory, and ends the command quietly.
          tokenCancelled(token).pipe(
            Effect.andThen(Effect.logInfo('User cancelled the download')),
            withLogChannel(CHANNEL),
            Effect.as(Option.none<string>()),
          ),
        ),
    );

    if (Option.isNone(extractedPath)) {
      return;
    }

    const result = yield* vscodeUi.ask(
      'info',
      `arXiv source downloaded to ${path.basename(extractedPath.value)}`,
      { items: ['Open Folder'] },
    );

    if (result === 'Open Folder') {
      yield* openDirectory(extractedPath.value).pipe(
        reportingFailure((error) =>
          showLoggedErrorMessage('Failed to open the folder', error),
        ),
      );
    }
  },
  // Shutdown interrupts this fiber while it waits on a host prompt or on
  // the download. That is a cancellation, not a download failure, so it must
  // not become a notification.
  reportingFailure((error) =>
    showLoggedErrorMessage('Failed to download arXiv source', error),
  ),
  withLogChannel(CHANNEL),
);
