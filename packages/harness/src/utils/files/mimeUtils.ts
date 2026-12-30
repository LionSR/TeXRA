// Standard library imports
import * as path from 'node:path';

// Third-party imports
import mime from 'mime-types';

import {
  getExtensionLowercase,
  normalizeFilePath,
} from '@utils/core/pathBasics';

const AUDIO_MIME_TYPE_OVERRIDES: Readonly<Record<string, string>> = {
  // mime-types does not expose every audio subtype accepted by current model SDKs.
  '.alaw': 'audio/alaw',
  '.l16': 'audio/l16',
  '.mulaw': 'audio/mulaw',
  '.opus': 'audio/opus',
};

/**
 * Accepts a full path, a dotfile name (`.opus`), or a bare extension (`opus`).
 * Returns the lowercase extension with a leading dot, or `''` for
 * extensionless paths that have a directory separator.
 */
function getExtension(pathOrExtension: string): string {
  const normalized = normalizeFilePath(pathOrExtension);
  const separatorIndex = normalized.lastIndexOf('/');
  const fileName = normalized.slice(separatorIndex + 1);

  // Dotfile with no further dot (e.g. `.opus`) — treat the whole name as the extension.
  if (fileName.startsWith('.') && !fileName.slice(1).includes('.')) {
    return fileName.toLowerCase();
  }

  const ext = path.extname(fileName);
  if (ext) return ext.toLowerCase();

  // Bare extension string like `opus` (no separator, no dot) → `.opus`.
  if (separatorIndex === -1) return `.${fileName.toLowerCase()}`;

  return '';
}

/**
 * Determine the MIME type for a file path or extension.
 * Returns null when the type cannot be resolved.
 */
export function getMimeType(filePath: string): string | null {
  const extension = getExtension(filePath);
  const override =
    extension && Object.hasOwn(AUDIO_MIME_TYPE_OVERRIDES, extension)
      ? AUDIO_MIME_TYPE_OVERRIDES[extension]
      : undefined;
  if (override) return override;

  return mime.lookup(filePath) || null;
}

/** A file a model can be given as itself rather than as text. */
export type Medium = 'pdf' | 'image' | 'audio';

/** Image and audio types whose files are text: SVG is XML, DXF a drawing's
 *  tagged text, XBM and XPM C source, and an M3U a list of files. The rest
 *  are types `mime-types` gives an extension that usually names a source
 *  file: `.pic` (a pic or LaTeX picture), `.fst` (F*), `.fbs` (FlatBuffers)
 *  and `.tap` (test output). No model takes one as media. */
const TEXT_MIME_TYPES: ReadonlySet<string> = new Set([
  'image/svg+xml',
  'image/vnd.dxf',
  'image/x-xbitmap',
  'image/x-xpixmap',
  'image/x-pict',
  'image/vnd.fst',
  'image/vnd.fastbidsheet',
  'image/vnd.tencent.tap',
  'audio/mpegurl',
  'audio/x-mpegurl',
]);

/**
 * The medium a MIME type is, or `null` for a file that is text or cannot be
 * read at all: the one reading of a type that `read_file`, an attached
 * message and a tool's stored result share.
 */
export function mediumOf(mimeType: string | null): Medium | null {
  if (mimeType === null || TEXT_MIME_TYPES.has(mimeType)) return null;
  if (mimeType === 'application/pdf') return 'pdf';
  if (mimeType.startsWith('audio/')) return 'audio';
  if (mimeType.startsWith('image/')) return 'image';
  return null;
}

/** Whether the file is a PDF, an image or audio by its extension
 *  ({@link mediumOf}). A name with no extension is none, whatever it spells. */
export function isMediaFile(filePath: string): boolean {
  return (
    getExtensionLowercase(filePath) !== '' &&
    mediumOf(getMimeType(filePath)) !== null
  );
}

/** MIME types for binary office document formats. */
const OFFICE_MIME_TYPES: ReadonlySet<string> = new Set([
  // Word processing
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.oasis.opendocument.text',
  'application/rtf',
  'text/rtf',
  // Spreadsheets
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.oasis.opendocument.spreadsheet',
  // Presentations
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.oasis.opendocument.presentation',
  // Apple iWork
  'application/vnd.apple.pages',
  'application/vnd.apple.numbers',
  'application/vnd.apple.keynote',
]);

/**
 * Whether the file is a binary office document, which cannot be read as
 * text: by the type its extension resolves to, which also covers the
 * formats' less common spellings (`.pps`, `.dot`, `.xlt`).
 * A name with no extension is none, whatever it spells: `pages`, `key`, or
 * a dotfile with no stem (`.doc`).
 */
export function isOfficeDocument(filePath: string): boolean {
  return (
    getExtensionLowercase(filePath) !== '' &&
    OFFICE_MIME_TYPES.has(getMimeType(filePath) ?? '')
  );
}
