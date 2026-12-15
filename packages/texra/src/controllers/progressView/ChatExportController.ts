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
import { ResourcesRoot } from '@texra/hosts/resourcesRoot';
import { formatChatAsMarkdown } from '@texra/controllers/export/chatExport/markdown';
import { generateExportFilename } from '@texra/controllers/export/chatExport/filenames';
import { loadChatExportInput } from '@texra/controllers/export/loadChatExportInput';
import {
  traceHtml,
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

/** A run with nothing to export, in every format: the reason the surface
 *  presents. */
const unavailable = ({ status }: TraceUnavailable) =>
  Effect.fail(
    new Rejected({ reason: TRANSCRIPT_EXPORT_COPY.unavailable[status] }),
  );

/**
 * Load the run's records and write its transcript. Missing records reject
 * with the reason the surface presents.
 */
export const writeTranscript = Effect.fn('writeTranscript')(function* (
  runId: RunId,
  format: 'html' | 'md',
  options: {
    /** The run's session, whose records the export reads: this process's
     *  own, or the service's. */
    readonly session: Session;
  },
) {
  if (format === 'md') {
    const exportInput = yield* loadChatExportInput(runId, options.session).pipe(
      Effect.catchTag('TraceUnavailable', unavailable),
    );
    return yield* writeExport(
      runId,
      generateExportFilename(exportInput, 'md'),
      formatChatAsMarkdown(exportInput),
    );
  }

  // The packaged resources hold the trace-viewer bundle the page embeds.
  const resourcesRoot = yield* ResourcesRoot;
  if (resourcesRoot === undefined) {
    return yield* new TranscriptExportFailed({
      message:
        'Export assets are missing in this build, so this conversation cannot be exported.',
    });
  }
  const { html, trace, record } = yield* traceHtml(
    options.session,
    runId,
    resourcesRoot,
  ).pipe(
    Effect.catch(
      (error): Effect.Effect<never, Rejected | TranscriptExportFailed> => {
        if (error instanceof TraceUnavailable) return unavailable(error);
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
  // The first row, the creation row when the run has one, carries the
  // launch time the filename is stamped with.
  const firstEvent = trace.events.at(0);
  if (firstEvent === undefined)
    return yield* new TranscriptExportFailed({
      message: `The assembled trace of run ${runId} is empty.`,
    });
  const filename = generateExportFilename(
    { timestamp: firstEvent.at, config: record },
    'html',
  );
  return yield* writeExport(runId, filename, html);
});
