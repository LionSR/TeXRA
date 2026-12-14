/**
 * Pick a transcript format, then open the written result and report it.
 * The writer is loaded only after the picker succeeds, so cancellation
 * reads no run records and window startup loads no export formatters.
 */

// Node imports
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

// Third-party imports
import { Effect, Schema } from 'effect';

// Local imports - export presentation
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import type { Dialogs, ExternalOpener, HostFailed } from '@texra/hosts/uiHosts';
import type { HostVerb } from '@texra/controllers/session/hostCallFailure';
import type { RunId } from '@texra-ai/worldline/schemas';
import { TRANSCRIPT_EXPORT_COPY } from '@ui/copy/transcriptExport';
import type { writeTranscript } from './ChatExportController';

export type TranscriptExportFormat = Parameters<typeof writeTranscript>[1];

/**
 * A step of the transcript export could not be carried out: the writer's
 * lazy load, the packaged resources or trace-viewer bundle it needs, or the
 * trace it assembles. `cause` is the value the failing step produced,
 * carried unchanged so a host classifies and words it exactly as it would
 * the bare value; a step that found the problem itself (no resources, an
 * empty trace) has none. A host's own capabilities (the format pick, the
 * open) fail with their `HostFailed`.
 */
export class TranscriptExportFailed extends Schema.TaggedError<TranscriptExportFailed>()(
  'TranscriptExportFailed',
  {
    message: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

type TranscriptExportPorts = Parameters<typeof writeTranscript>[2] & {
  /** A cancelled format picker answers `undefined`. */
  readonly pickFormat: Effect.Effect<
    TranscriptExportFormat | undefined,
    HostFailed
  >;
  /** A written file, in the window's viewer for it. */
  readonly openPath: (filePath: string) => HostVerb<void>;
  /** A written page, in the browser. */
  readonly openExternal: ExternalOpener['openExternal'];
  readonly notify: Dialogs['notify'];
};

/** Ask for a format, write the export, and open it using the host's viewer. */
export const exportRunTranscript = Effect.fn('exportRunTranscript')(function* (
  runId: RunId,
  ports: TranscriptExportPorts,
) {
  const format = yield* ports.pickFormat;
  if (!format) return;
  const writer = yield* Effect.tryPromise({
    try: () => import('@texra/controllers/progressView/ChatExportController'),
    catch: (cause) =>
      new TranscriptExportFailed({
        message: toErrorMessage(cause),
        cause,
      }),
  });
  const result = yield* writer.writeTranscript(runId, format, ports);
  if (result.format !== 'tex') {
    // A page opens in the browser; the other formats are files to read.
    yield* result.format === 'html'
      ? ports.openExternal(pathToFileURL(result.absolutePath).href)
      : ports.openPath(result.absolutePath);
    yield* ports.notify(
      'info',
      TRANSCRIPT_EXPORT_COPY.exported(path.basename(result.storagePath)),
    );
    return;
  }
  if (result.pdfPath) {
    yield* ports.openPath(result.pdfPath);
    yield* ports.notify(
      'info',
      TRANSCRIPT_EXPORT_COPY.compiled(path.basename(result.pdfPath)),
    );
    return;
  }
  if (result.logTail) {
    yield* Effect.logError(
      `LaTeX export compilation failed for ${result.storagePath}:\n${result.logTail}`,
    ).pipe(
      Effect.annotateLogs({
        data: { storagePath: result.storagePath, logTail: result.logTail },
      }),
      withLogChannel('ExportTranscript'),
    );
  }
  yield* ports.openPath(result.absolutePath);
  yield* ports.notify('warning', TRANSCRIPT_EXPORT_COPY.compileFailed);
});
