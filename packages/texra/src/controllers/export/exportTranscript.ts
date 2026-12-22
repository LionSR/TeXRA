/**
 * Pick a transcript format, then open the written result and report it.
 * The writer is loaded only after the picker succeeds, so cancellation
 * reads no run records and window startup loads no export formatters.
 */

// Node imports
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

// Third-party imports
import { Effect } from 'effect';

// Local imports - export presentation
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { ensureError, Rejected } from '@texra-ai/worldline/schemas';
import type { Dialogs, ExternalOpener, HostFailed } from '@texra/hosts/uiHosts';
import type { HostVerb } from '@texra/controllers/session/hostCallFailure';
import type { RunId } from '@texra-ai/worldline/schemas';
import type { TranscriptFormat } from '@texra/controllers/export/renderTranscript';
import { TRANSCRIPT_EXPORT_COPY } from '@ui/copy/transcriptExport';
import type { writeTranscript } from './writeTranscript';

/** The export stops with `reason`; `cause` goes to the log. */
export const exportFailed = (reason: string, cause: unknown) =>
  Effect.logError(`Transcript export failed: ${reason}`).pipe(
    Effect.annotateLogs({ data: cause }),
    withLogChannel('TranscriptExport'),
    Effect.andThen(Effect.fail(new Rejected({ reason }))),
  );

type TranscriptExportPorts = Parameters<typeof writeTranscript>[2] & {
  /** A cancelled format picker answers `undefined`. */
  readonly pickFormat: Effect.Effect<TranscriptFormat | undefined, HostFailed>;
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
    try: () => import('@texra/controllers/export/writeTranscript'),
    catch: ensureError,
  }).pipe(Effect.catch((error) => exportFailed(error.message, error)));
  const file = yield* writer.writeTranscript(runId, format, ports);
  // A page opens in the browser; Markdown is a file to read.
  yield* format === 'html'
    ? ports.openExternal(pathToFileURL(file).href)
    : ports.openPath(file);
  yield* ports.notify(
    'info',
    TRANSCRIPT_EXPORT_COPY.exported(path.basename(file)),
  );
});
