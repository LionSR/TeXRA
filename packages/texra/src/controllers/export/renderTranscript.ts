/**
 * A stored run's transcript in one export format, as every host writes it:
 * the CLI to stdout, the GUI beneath the run's storage directory. Each host
 * words the failures itself.
 */

// Third-party imports
import { Effect, Schema, type FileSystem, type PlatformError } from 'effect';

// Local imports
import type { SessionHistory } from '@texra-ai/worldline';
import type { RunId } from '@texra-ai/worldline/schemas';
import { ResourcesRoot } from '@texra/hosts/resourcesRoot';
import { generateExportFilename } from '@texra/controllers/export/chatExport/filenames';
import { formatChatAsMarkdown } from '@texra/controllers/export/chatExport/markdown';
import {
  loadChatExportInput,
  type ChatExportInputUnreadable,
} from '@texra/controllers/export/loadChatExportInput';
import {
  traceHtml,
  type TraceUnavailable,
  type TraceViewerMissing,
} from '@texra/controllers/export/standaloneTraceHtml';

/** The formats a transcript exports to: `html` is a self-contained
 *  trace-viewer replay, `md` the conversation as Markdown. */
export const TRANSCRIPT_FORMATS = Object.freeze(['html', 'md'] as const);

export type TranscriptFormat = (typeof TRANSCRIPT_FORMATS)[number];

/** The process serves no packaged resources (`ResourcesRoot`), so there is
 *  no trace-viewer bundle for an HTML page to embed. */
export class ExportAssetsMissing extends Schema.TaggedError<ExportAssetsMissing>()(
  'ExportAssetsMissing',
  {},
) {}

/**
 * The run's transcript in `format` and the descriptive filename it is
 * written under. `md` reads the stored setup and conversation; `html`
 * embeds the run's trace into the packaged trace-viewer bundle.
 */
export const renderTranscript = Effect.fn('renderTranscript')(function* (
  session: SessionHistory,
  runId: RunId,
  format: TranscriptFormat,
): Effect.fn.Return<
  { readonly filename: string; readonly text: string },
  // Listed apart: inferred, the tagged errors would merge into `Error`.
  | ChatExportInputUnreadable
  | TraceUnavailable
  | ExportAssetsMissing
  | TraceViewerMissing
  | PlatformError.PlatformError
  | Error,
  FileSystem.FileSystem
> {
  if (format === 'md') {
    const input = yield* loadChatExportInput(runId, session);
    return {
      filename: generateExportFilename(input, 'md'),
      text: formatChatAsMarkdown(input),
    };
  }
  const resourcesRoot = yield* ResourcesRoot;
  if (resourcesRoot === undefined) return yield* new ExportAssetsMissing();
  const page = yield* traceHtml(session, runId, resourcesRoot);
  return {
    filename: generateExportFilename(page, 'html'),
    text: page.html,
  };
});
