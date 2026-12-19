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
  TranscriptUnreadable,
} from '@texra/controllers/export/standaloneTraceHtml';
import { TRANSCRIPT_EXPORT_COPY } from '@ui/copy/transcriptExport';
import { TranscriptExportFailed } from './exportTranscript';
import type { Session } from '@texra-ai/worldline';
import type { RunId } from '@texra-ai/worldline/schemas';

/** Write one export into its run's storage directory; answers the file's
 *  absolute path. */
const writeExport = Effect.fn('writeTranscript.writeExport')(function* (
  runDirectory: string,
  filename: string,
  content: string,
) {
  const storageFs = yield* StorageFs;
  const file = path.join(runDirectory, filename);
  yield* storageFs.makeDirectory(runDirectory, { recursive: true });
  yield* storageFs.writeFileString(file, content);
  return file;
});

/**
 * Load the run's records and write its transcript. Missing records reject
 * with the reason the surface presents.
 */
export const writeTranscript = Effect.fn('writeTranscript')(function* (
  runId: RunId,
  format: TranscriptFormat,
  options: {
    /** The run's session, whose records the export reads: this process's
     *  own, or the service's. */
    readonly session: Session;
  },
) {
  const { filename, text } = yield* renderTranscript(
    options.session,
    runId,
    format,
  ).pipe(
    Effect.catch(
      (
        error,
      ): Effect.Effect<
        never,
        Rejected | TranscriptExportFailed | TranscriptUnreadable
      > => {
        // A run with nothing to export, in every format: the reason the
        // surface presents.
        if (error instanceof TraceUnavailable)
          return Effect.fail(
            new Rejected({
              reason: TRANSCRIPT_EXPORT_COPY.unavailable[error.status],
            }),
          );
        // A failed read of the run's records reaches the caller as it is.
        if (error instanceof TranscriptUnreadable) return Effect.fail(error);
        if (error instanceof TraceViewerMissing)
          return Effect.fail(
            new TranscriptExportFailed({
              message: `HTML export template is missing (${error.path}). Reinstall or rebuild TeXRA.`,
              cause: error,
            }),
          );
        return Effect.fail(
          new TranscriptExportFailed({
            message: toErrorMessage(error),
            cause: error,
          }),
        );
      },
    ),
  );
  return yield* writeExport(
    runDirUnder(options.session.roots.storage, runId),
    filename,
    text,
  );
});
