/**
 * Write a transcript in the chosen format. The GUI loads this module only
 * after a format is selected, keeping the formatters out of window startup.
 * File opening and notices belong to the caller.
 */

// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect } from 'effect';

// Local imports - export data and storage
import { runDirUnder, StorageFs } from '@texra-ai/worldline/plugins';
import { toErrorMessage, Rejected } from '@texra-ai/worldline/schemas';
import {
  renderTranscript,
  type TranscriptFormat,
} from '@texra/controllers/export/renderTranscript';
import {
  TraceUnavailable,
  TraceViewerMissing,
} from '@texra/controllers/export/standaloneTraceHtml';
import { TRANSCRIPT_EXPORT_COPY } from '@ui/copy/transcriptExport';
import { exportFailed } from './exportTranscript';
import type { Session } from '@texra-ai/worldline';
import type { RunId } from '@texra-ai/worldline/schemas';

/**
 * Load the run's records and write its transcript into the run's storage
 * directory; answers the file's absolute path. A failure rejects with the
 * reason the surface presents.
 */
export const writeTranscript = Effect.fn('writeTranscript')(
  function* (
    runId: RunId,
    format: TranscriptFormat,
    /** The run's session, whose records the export reads: this process's
     *  own, or the service's. */
    { session }: { readonly session: Session },
  ) {
    const { filename, text } = yield* renderTranscript(session, runId, format);
    const storageFs = yield* StorageFs;
    const directory = runDirUnder(session.roots.storage, runId);
    const file = path.join(directory, filename);
    yield* storageFs.makeDirectory(directory, { recursive: true });
    yield* storageFs.writeFileString(file, text);
    return file;
  },
  Effect.catch((error) => {
    // A run with nothing to export, in every format.
    if (error instanceof TraceUnavailable)
      return Effect.fail(
        new Rejected({
          reason: TRANSCRIPT_EXPORT_COPY.unavailable[error.status],
        }),
      );
    return exportFailed(
      error instanceof TraceViewerMissing
        ? `HTML export template is missing (${error.path}). Reinstall or rebuild TeXRA.`
        : toErrorMessage(error),
      error,
    );
  }),
);
