// Third-party imports
import { Effect } from 'effect';
import * as vscode from 'vscode';

// Local imports - utils
import { logFailure } from '@texra-ai/worldline/plugins';
import { workspaceRelativePath } from '@texra-ai/worldline/node';
import {
  reportingFailure,
  showLoggedErrorMessage,
  showLoggedMessage,
} from '@frontend/ui/errorHandlingUtils';
import { vscodeUi } from '@frontend/hosts/VscodeUiHost';
import { fromHost } from '@texra/controllers/session/hostCallFailure';
import { isLatexFile, LATEX_EXTENSIONS } from '@texra/shared/latexFileTypes';
import type { WorkspaceRoots } from '@texra-ai/worldline';

const CHANNEL = 'ActiveFileGuards';

interface GuardedLatexCommandOptions {
  /** Description of the action being performed (e.g. "indent LaTeX document"). */
  action: string;
  /** Whether to save the document before proceeding (default: false) */
  saveDocument?: boolean;
  /** Message surfaced and logged when the operation throws. */
  errorMessage: string;
}

/**
 * Run a command against the active editor's document, given as its path
 * relative to the workspace: the document must exist and be a LaTeX file,
 * saved first when `saveDocument` asks. A failed guard tells the user and
 * logs on the caller's channel; anything the operation throws is surfaced
 * once.
 */
export function runGuardedLatexCommand<R = never>(
  roots: WorkspaceRoots,
  options: GuardedLatexCommandOptions,
  operation: (relativePath: string) => Effect.Effect<void, Error, R>,
): Effect.Effect<void, never, R> {
  const { action, saveDocument = false, errorMessage } = options;

  return Effect.gen(function* () {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      yield* vscodeUi.notify('warning', 'Open a LaTeX file first.');
      yield* Effect.logWarning(`Cannot ${action}: no active editor found.`);
      return;
    }

    if (!isLatexFile(editor.document.fileName)) {
      yield* vscodeUi.notify(
        'warning',
        `This command only works with LaTeX files (${LATEX_EXTENSIONS.join(', ')}).`,
      );
      yield* Effect.logWarning(
        `Cannot ${action}: active document is not a LaTeX file.`,
      );
      return;
    }

    if (saveDocument && editor.document.isDirty) {
      // A rejected save is the same answer as a declined one.
      const saved = yield* fromHost('document.save', () =>
        editor.document.save(),
      ).pipe(
        Effect.catch((error) =>
          logFailure(
            CHANNEL,
            'Saving the active document failed',
          )(error.cause).pipe(Effect.as(false)),
        ),
      );
      if (!saved) {
        yield* showLoggedMessage(
          'Could not save the current file. Please save and try again.',
        );
        return;
      }
    }

    yield* operation(
      workspaceRelativePath(roots.workspace, editor.document.fileName),
    );
  }).pipe(
    // The command's one terminal boundary: a failed guard step and a failed
    // operation are reported alike, as the squashed cause. An interrupt is
    // not one of them: an extension-host reload or deactivation while a guarded LaTeX
    // command runs is a cancellation, and re-raising it keeps a spurious
    // "Failed to ..." toast off the screen.
    reportingFailure((error) => showLoggedErrorMessage(errorMessage, error)),
  );
}
