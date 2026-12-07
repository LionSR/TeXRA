/** Descriptive filename generation for chat exports. */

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
 * Example: `texra-chat-2026-03-05-research-claude-sonnet.md`
 */
export function generateExportFilename(
  input: ExportFilenameInput,
  extension: 'md' | 'tex' | 'html',
): string {
  // The local day, as the export's own header states the time: the UTC day
  // names an evening export west of Greenwich for the day after.
  const at = new Date(input.timestamp);
  const day = [at.getFullYear(), at.getMonth() + 1, at.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
  const parts = ['texra-chat', day];

  if (input.config.label) {
    parts.push(sanitizeFilename(input.config.label));
  }
  if (input.config.model) {
    const shortModel = input.config.model
      .replace(/[-_]\d+[-_]\d+.*$/, '')
      .replace(/[-_]\d{8}$/, '');
    parts.push(sanitizeFilename(shortModel));
  }

  return `${parts.join('-')}.${extension}`;
}

function sanitizeFilename(name: string): string {
  return name
    .toLowerCase()
    .replaceAll(/[^a-z0-9-]/g, '-')
    .replaceAll(/-+/g, '-')
    .replaceAll(/^-|-$/g, '');
}
