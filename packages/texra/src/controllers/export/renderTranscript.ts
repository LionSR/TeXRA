/**
 * A stored run's transcript in one export format, as every host writes it:
 * the CLI to stdout, the GUI beneath the run's storage directory. Each host
 * words the failures itself.
 */

// Third-party imports
import { Effect, type FileSystem, type PlatformError } from 'effect';

// Local imports
import type { SessionHistory } from '@texra-ai/worldline';
import { toErrorMessage, type RunId } from '@texra-ai/worldline/schemas';
import { ResourcesRoot } from '@texra/hosts/resourcesRoot';
import { generateExportFilename } from '@texra/controllers/export/chatExport/filenames';
import { formatChatAsMarkdown } from '@texra/controllers/export/chatExport/markdown';
import {
  traceHtml,
  TraceUnavailable,
  TranscriptUnreadable,
  type TraceViewerMissing,
} from '@texra/controllers/export/standaloneTraceHtml';

/** The formats a transcript exports to: `html` is a self-contained
 *  trace-viewer replay, `md` the conversation as Markdown. */
export const TRANSCRIPT_FORMATS = Object.freeze(['html', 'md'] as const);

export type TranscriptFormat = (typeof TRANSCRIPT_FORMATS)[number];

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
  | TranscriptUnreadable
  | TraceUnavailable
  | TraceViewerMissing
  | PlatformError.PlatformError,
  FileSystem.FileSystem | ResourcesRoot
> {
  if (format === 'md') {
    const { records } = session;
    const [setup, conversation] = yield* Effect.all(
      [records.readSetup(runId), records.readConversation(runId)],
      { concurrency: 2 },
    ).pipe(
      Effect.mapError(
        (cause) =>
          new TranscriptUnreadable({ message: toErrorMessage(cause), cause }),
      ),
    );
    if (!setup) return yield* new TraceUnavailable({ status: 'no_record' });
    if (!setup.config || conversation.length === 0)
      return yield* new TraceUnavailable({ status: 'no_rows' });
    const input = {
      timestamp: setup.launchedAt,
      description: setup.description,
      config: setup.config,
      nodes: conversation,
    };
    return {
      filename: generateExportFilename(input, 'md'),
      text: formatChatAsMarkdown(input),
    };
  }
  const page = yield* traceHtml(session, runId, yield* ResourcesRoot);
  return {
    filename: generateExportFilename(page, 'html'),
    text: page.html,
  };
});
