import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { Effect, FileSystem } from 'effect';
import { shell } from 'electron';

import { meansAbsent } from '@texra-ai/worldline/node';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { externalOpenFailed, HostFailed } from '@texra/hosts/uiHosts';
import type { BuildDisplayFn } from '@texra/controllers/approval/latexPreview';

import { DESKTOP_PDF_COMMANDS } from '../shared/desktopPdfMessages.js';
import type { DesktopPush } from '../shared/desktopOutboundMessages.js';
import type { FileLocation } from '@texra-ai/worldline/schemas';
import type { WorkspaceRoots } from '@texra-ai/worldline';

/**
 * The desktop's shell-facing open surface. `openExternal` and `openPath` are
 * the programs themselves: an Effect-native caller yields a member, and the
 * host entries that answer a framework callback run it once.
 *
 * `openBuildDisplayIn` answers with the core {@link BuildDisplayFn}, a
 * program like the rest: the approval controller forks it onto a fiber of its
 * own so a build outlives the preview program whose race for the first answer interrupts it.
 */
interface DesktopPreviewHost {
  /** Open a URL in the default browser. The shell's rejection is
   *  {@link HostFailed}; the caller presents it. */
  openExternal(url: string): Effect.Effect<void, HostFailed>;
  /** Open a workspace file in the OS default application; a file that is
   *  not there, or the shell's refusal, is {@link HostFailed}. Its probe
   *  reads the caller's filesystem. */
  openPath(
    filePath: string,
  ): Effect.Effect<void, HostFailed, FileSystem.FileSystem>;
  /** Show the PDF at `pdfPath` in the reader tab of the project whose
   *  session is `session`. A file that is not there is the tab's to report. */
  showPdf(session: string, pdfPath: string): void;
  /**
   * The build-and-show preview of one open project: a LaTeX source compiles
   * against `roots` (its workspace, its LaTeX settings) and its PDF opens in
   * that project's workbench.
   */
  openBuildDisplayIn(roots: WorkspaceRoots): BuildDisplayFn;
}

export function createDesktopPreviewHost(
  postToRenderer: (message: DesktopPush) => void,
): DesktopPreviewHost {
  /** The PDFs this host has shown: each tab reload names the newest. */
  let builds = 0;

  // Every show gets its own number, so an open tab reloads a PDF that was
  // rebuilt or rewritten under the same name. The tab is the renderer's pdf
  // workbench tab (an `<iframe>` on Electron's built-in Chromium viewer).
  const showPdf = (session: string, pdfPath: string): void =>
    postToRenderer({
      command: DESKTOP_PDF_COMMANDS.SHOW_PDF,
      session,
      title: path.basename(pdfPath),
      pdfUrl: pathToFileURL(pdfPath).href,
      build: ++builds,
    });

  const openPath = Effect.fn('openPath')(function* (
    filePath: string,
  ): Effect.fn.Return<void, HostFailed, FileSystem.FileSystem> {
    const failure = (message: string) =>
      new HostFailed({ member: 'openPath', message, cause: undefined });
    const fs = yield* FileSystem.FileSystem;
    yield* fs
      .access(filePath)
      .pipe(
        Effect.mapError((error) =>
          failure(
            meansAbsent(error)
              ? `File not found: ${filePath}`
              : `Cannot access file ${filePath}: ${toErrorMessage(error)}`,
          ),
        ),
      );

    const openFailed = (message: string) =>
      failure(`Failed to open file ${filePath}: ${message}`);
    const shellError = yield* Effect.tryPromise({
      try: () => shell.openPath(filePath),
      catch: (cause) => openFailed(toErrorMessage(cause)),
    });

    if (shellError) return yield* openFailed(shellError);
  });

  const openExternal = (url: string): Effect.Effect<void, HostFailed> =>
    Effect.tryPromise({
      try: () => shell.openExternal(url),
      catch: (cause) =>
        externalOpenFailed(url, 'openExternal', toErrorMessage(cause), cause),
    });

  const openBuildDisplayIn = (roots: WorkspaceRoots): BuildDisplayFn =>
    Effect.fn('desktopPreviewHost.openBuildDisplay')(function* (
      fileLocation: FileLocation,
    ) {
      // Loaded on the first preview, not with the window.
      const { compileForDisplay } = yield* Effect.promise(
        () => import('@texra/controllers/approval/latexPreview'),
      );
      // The PDF lands beside its source; a failure's sentence is presented in
      // a native dialog (desktopWindowHost.ts's `presented`).
      const folder = path.dirname(fileLocation.absolutePath);
      const pdfPath = yield* compileForDisplay(roots, fileLocation, folder);

      // A successful build names a PDF on disk.
      showPdf(roots.storage, pdfPath);
      return folder;
    });

  return { openBuildDisplayIn, openExternal, openPath, showPdf };
}
