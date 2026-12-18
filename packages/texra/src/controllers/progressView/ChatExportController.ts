/**
 * Write a transcript in the chosen format. The GUI loads this module only
 * after a format is selected, keeping the formatters out of window startup.
 * File opening and notices belong to the caller.
 */

// Third-party imports
import { Effect } from 'effect';

// Local imports - export data and storage
import { StorageFs } from '@texra-ai/worldline/plugins';
import { toErrorMessage, Rejected } from '@texra-ai/worldline/schemas';
import { ChatExportInputUnreadable } from '@texra/controllers/export/loadChatExportInput';
import {
  ExportAssetsMissing,
  renderTranscript,
  type TranscriptFormat,
} from '@texra/controllers/export/renderTranscript';
import {
  TraceUnavailable,
  TraceViewerMissing,
} from '@texra/controllers/export/standaloneTraceHtml';
import { TRANSCRIPT_EXPORT_COPY } from '@ui/copy/transcriptExport';
import { TranscriptExportFailed } from './exportTranscript';
import type { Session } from '@texra-ai/worldline';
import type { RunId } from '@texra-ai/worldline/schemas';

/** Write one export beneath its run's storage directory. */
const writeExport = Effect.fn('writeTranscript.writeExport')(function* (
  runId: RunId,
  filename: string,
  content: string,
) {
  const storagePath = `executions/${runId}/${filename}`;
  const storageFs = yield* StorageFs;
  yield* storageFs.makeDirectory(`executions/${runId}`, { recursive: true });
  yield* storageFs.writeFileString(storagePath, content);
  return {
    storagePath,
    absolutePath: yield* storageFs.resolve(storagePath),
  };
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
        Rejected | TranscriptExportFailed | ChatExportInputUnreadable
      > => {
        // A run with nothing to export, in every format: the reason the
        // surface presents.
        if (error instanceof TraceUnavailable)
          return Effect.fail(
            new Rejected({
              reason: TRANSCRIPT_EXPORT_COPY.unavailable[error.status],
            }),
          );
        // The Markdown input's own read failure reaches the caller as it is.
        if (error instanceof ChatExportInputUnreadable)
          return Effect.fail(error);
        // The packaged resources hold the trace-viewer bundle the page embeds.
        if (error instanceof ExportAssetsMissing)
          return Effect.fail(
            new TranscriptExportFailed({
              message:
                'Export assets are missing in this build, so this conversation cannot be exported.',
            }),
          );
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
  return yield* writeExport(runId, filename, text);
});
