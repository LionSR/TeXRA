import * as os from 'node:os';
import * as path from 'node:path';
import {
  getFileStem,
  type FileLocation,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';

import * as vscode from 'vscode';
import {
  Duration,
  Effect,
  FileSystem,
  Result,
  Schedule,
  type PlatformError,
} from 'effect';

import { pathExists } from '@texra-ai/worldline/node';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { executeVscodeCommand } from '@frontend/system/commandUtils';
import { showLoggedMessage } from '@frontend/ui/errorHandlingUtils';
import { openFileInEditor } from '@frontend/vscode/vscodeEditor';
import { compileForDisplay } from '@texra/controllers/approval/latexPreview';
import { LATEX_RECOMMENDED_SETTINGS } from '@texra/shared/constants/latexToolchain';

// Local imports - utilities
import type { WorkspaceRoots } from '@texra-ai/worldline';

const CHANNEL = 'OpenBuildUtils';

/**
 * Resolve `latex-workshop.latex.outDir` by expanding all LaTeX Workshop
 * placeholders for the given file. Unset or blank, it is the output
 * directory TeXRA recommends; a relative result resolves against the
 * file's directory.
 */
function resolveLatexWorkshopOutDir(
  filePath: string,
  workspace: string | undefined,
): string {
  const normalizedRaw =
    vscode.workspace
      .getConfiguration('latex-workshop.latex')
      .get<string>('outDir')
      ?.trim() || LATEX_RECOMMENDED_SETTINGS.outDir.value;

  const dir = path.dirname(filePath);

  const docfile = getFileStem(filePath);
  const doc = path.join(dir, docfile);
  // The window's workspace, not the file's folder: LaTeX Workshop's
  // `replaceArgumentPlaceholders` expands these against the first workspace
  // folder, which is the one the window's roots name, and the viewer looks
  // for the PDF where it would.
  const workspaceFolder = workspace ?? dir;
  const relativeDir = path.relative(workspaceFolder, dir);
  const relativeDoc = path.relative(workspaceFolder, doc);

  const values: Readonly<Record<string, string>> = {
    '%DOC_EXT_W32%': filePath.replaceAll('/', '\\'),
    '%DOCFILE_EXT%': path.basename(filePath),
    '%DOC_EXT%': filePath,
    '%DOCFILE%': docfile,
    '%DOC_W32%': doc.replaceAll('/', '\\'),
    '%DOC%': doc,
    '%DIR_W32%': dir.replaceAll('/', '\\'),
    '%DIR%': dir,
    '%WORKSPACE_FOLDER%': workspaceFolder,
    '%RELATIVE_DIR%': relativeDir,
    '%RELATIVE_DOC%': relativeDoc,
    '%TMPDIR%': os.tmpdir(),
  };

  // One pass over whole placeholders (each name ends at its `%`, so none is
  // a prefix of another), each value from a function: a path holding `$&` or
  // a placeholder's name is inserted as written.
  const resolved = normalizedRaw.replaceAll(
    new RegExp(Object.keys(values).join('|'), 'g'),
    (placeholder) => values[placeholder] ?? placeholder,
  );

  return path.resolve(dir, resolved);
}

/**
 * Invoke the LaTeX Workshop build command for a file, warn-logging on the
 * caller's channel on failure. `warnLabel` prefixes the failure message so
 * callers keep their diagnostic context.
 */
export const invokeLatexWorkshopBuild = (
  uri: vscode.Uri,
  warnLabel: string,
): Effect.Effect<void> =>
  executeVscodeCommand('latex-workshop.build', uri).pipe(
    Effect.catch((err) =>
      Effect.logWarning(`${warnLabel}: ${toErrorMessage(err)}`),
    ),
  );

// LaTeX Workshop may return early while its build on save is running.
const PDF_WRITE_BUDGET = Duration.seconds(15);
const PDF_POLL_INTERVAL = Duration.millis(250);

/**
 * Show the LaTeX source the approval has just staged. LaTeX Workshop
 * builds workspace files and reports its own failures. For other files
 * the internal compiler supplies the project's search paths and verifies
 * the PDF where the viewer expects it. Answers the folder either build
 * writes into, LaTeX Workshop's `outDir`.
 */
export const openBuilt = Effect.fn('openBuild.openBuilt')(function* (
  roots: WorkspaceRoots,
  location: FileLocation,
) {
  const uri = vscode.Uri.file(location.absolutePath);
  const outDir = resolveLatexWorkshopOutDir(
    location.absolutePath,
    roots.workspace,
  );
  yield* openFileInEditor(uri.fsPath, { preview: true, preserveFocus: true });
  let ready: Effect.Effect<unknown, PlatformError.PlatformError> = Effect.void;
  if (location.kind === 'workspace') {
    yield* invokeLatexWorkshopBuild(uri, 'LaTeX Workshop build failed');
    const pdfPath = path.join(
      outDir,
      `${getFileStem(location.absolutePath)}.pdf`,
    );
    const fs = yield* FileSystem.FileSystem;
    ready = pathExists(fs, pdfPath).pipe(
      Effect.repeat({
        schedule: Schedule.spaced(PDF_POLL_INTERVAL),
        until: (exists) => exists,
      }),
      Effect.timeoutOrElse({
        duration: PDF_WRITE_BUDGET,
        orElse: () =>
          Effect.logWarning(
            `The build had not written ${pdfPath} after ${Duration.format(PDF_WRITE_BUDGET)}; opening the PDF viewer anyway`,
          ),
      }),
    );
  } else {
    const built = yield* Effect.result(
      compileForDisplay(roots, location, outDir),
    );
    if (Result.isFailure(built)) {
      yield* showLoggedMessage(built.failure.message);
      return outDir;
    }
  }

  // The viewer may still be waiting when this returns. Closing the view
  // cancels that wait.
  const viewer = ready.pipe(
    Effect.andThen(executeVscodeCommand('latex-workshop.view')),
    Effect.andThen(executeVscodeCommand('latex-workshop.refresh-viewer')),
    Effect.catch((error) =>
      Effect.logWarning(`PDF viewer failed: ${toErrorMessage(error)}`),
    ),
  );
  yield* Effect.forkScoped(viewer, { startImmediately: true });
  return outDir;
}, withLogChannel(CHANNEL));
