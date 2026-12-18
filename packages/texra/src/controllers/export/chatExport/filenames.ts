/** Descriptive filename generation for chat exports. */

import { getModelLabel } from '@texra-ai/worldline/schemas';
import type { TranscriptFormat } from '@texra/controllers/export/renderTranscript';

/**
 * Minimal fields these generators read. `ChatExportInput` satisfies this
 * structurally, so callers pass either the full input or an ad-hoc object of
 * the same shape without building a whole `ChatExportInput` for a filename.
 */
interface ExportFilenameInput {
  readonly timestamp: number;
  readonly config: { readonly label?: string; readonly model?: string };
}

/**
 * Generate a descriptive filename for the export.
 * Example: `texra-chat-2026-03-05-research-claude-opus-5-5.md`: the model
 * as its catalog label names it, without the effort the stored id carries.
 */
export function generateExportFilename(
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
