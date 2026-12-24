import { app, dialog } from 'electron';

import { formatFatalErrorDetail } from '@texra-ai/worldline/host';
import {
  FATAL_ERROR_HEADLINE,
  FATAL_ERROR_REPORT_LINE,
} from '@ui/copy/fatalError';
import { DESKTOP_HEADLESS } from './desktopPresentation.js';

/**
 * Set by the first fatal error, from which every path quits the app: a
 * later one is only logged, and a window closing on the way out asks no
 * discard question. The process's own handlers write it, outside any
 * runtime (the runtime may be what failed).
 */
let fatalErrorReported = false;

export function isFatalDesktopShutdownRequested(): boolean {
  return fatalErrorReported;
}

export function reportFatalStartupError(error: unknown): void {
  reportFatalDesktopError(error, false);
}

/**
 * Installs the fatal post-startup rejection path. Unhandled main-process
 * failures cannot safely continue with a partially-updated Electron state.
 */
export function installPostStartupRejectionHandler(): void {
  process.on('unhandledRejection', (error) =>
    reportFatalDesktopError(error, app.isReady()),
  );
}

/** `running` once the app was up: its dialog must not block the main process
 *  the other windows still need. */
function reportFatalDesktopError(error: unknown, running: boolean): void {
  const detail = formatFatalErrorDetail(error);
  console.error(`Fatal TeXRA desktop error:\n${detail}`);
  if (fatalErrorReported) return;
  fatalErrorReported = true;
  const report = `${detail}\n\n${FATAL_ERROR_REPORT_LINE}`;

  const showFailureDialog = (): void => {
    if (DESKTOP_HEADLESS) {
      app.exit(1);
      return;
    }
    if (running) {
      void dialog
        .showMessageBox({
          type: 'error',
          message: FATAL_ERROR_HEADLINE,
          detail: report,
        })
        .catch((dialogError: unknown) => {
          console.error('Failed to display fatal TeXRA error:', dialogError);
        })
        .finally(() => app.quit());
      return;
    }
    dialog.showErrorBox(FATAL_ERROR_HEADLINE, report);
    app.quit();
  };

  if (app.isReady()) {
    showFailureDialog();
    return;
  }

  app.once('ready', showFailureDialog);
}

export function installFatalStartupHandlers(): () => void {
  process.on('uncaughtException', reportFatalStartupError);
  process.on('unhandledRejection', reportFatalStartupError);

  return () => {
    process.off('uncaughtException', reportFatalStartupError);
    process.off('unhandledRejection', reportFatalStartupError);
  };
}
