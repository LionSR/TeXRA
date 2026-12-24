/**
 * A stored run's transcript in one export format, as every host writes it:
 * the CLI to stdout, the GUI beneath the run's storage directory. Each host
 * words the failures itself.
 */

// Third-party imports
import { Effect, type FileSystem, type PlatformError } from 'effect';

// Local imports
import type { SessionHistory } from '@texra-ai/worldline';
import {
  getModelLabel,
  toErrorMessage,
  type RunId,
} from '@texra-ai/worldline/schemas';
import { ResourcesRoot } from '@texra/hosts/resourcesRoot';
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

/** The fields an export's filename is built from. */
interface ExportFilenameInput {
  readonly timestamp: number;
  readonly config: { readonly label?: string; readonly model?: string };
}

/**
 * A descriptive filename for the export.
 * Example: `texra-chat-2026-03-05-research-claude-opus-5-6.md`: the model
 * as its catalog label names it, without the effort the stored id carries.
 */
function generateExportFilename(
  input: ExportFilenameInput,
  extension: TranscriptFormat,
): string {
  // The local day, as the export's own header states the time: the UTC day
  // names an evening export west of Greenwich for the day after.
  const at = new Date(input.timestamp);
  const day = [at.getFullYear(), at.getMonth() + 1, at.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
  // A label with no ASCII letter or digit leaves nothing to name the file by.
  const parts = [
    'texra-chat',
    day,
    sanitizeFilename(input.config.label ?? ''),
    sanitizeFilename(
      input.config.model ? getModelLabel(input.config.model) : '',
    ),
  ].filter(Boolean);

  return `${parts.join('-')}.${extension}`;
}

function sanitizeFilename(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]/g, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-|-$/g, '');
}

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
