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

/** True when the MIME type is in the `image/*` family. */
export function isImageMimeType(mimeType: string | null | undefined): boolean {
  return mimeType?.startsWith('image/') ?? false;
}

/** An image a model can be shown. An SVG is XML no model takes as an image,
 *  so it is read as the text it is. */
export function isViewableImageMimeType(
  mimeType: string | null | undefined,
): boolean {
  return isImageMimeType(mimeType) && mimeType !== 'image/svg+xml';
}

/**
 * Whether the type is a medium a model can be given as itself: a PDF, audio
 * or an image. A file of any other type is text, or cannot be read.
 */
export function isMediaMimeType(mimeType: string | null): mimeType is string {
  return (
    mimeType !== null &&
    (mimeType === 'application/pdf' ||
      mimeType.startsWith('audio/') ||
      isImageMimeType(mimeType))
  );
}

/** File extensions for binary office document formats (lowercase, with leading dot). */
const OFFICE_EXTENSIONS: readonly string[] = Object.freeze([
  // Word processing
  '.doc',
  '.docx',
  '.odt',
  '.rtf',
  // Spreadsheets
  '.xls',
  '.xlsx',
  '.ods',
  // Presentations
  '.ppt',
  '.pptx',
  '.odp',
  // Apple iWork
  '.pages',
  '.numbers',
  '.key',
]);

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
 * text: by its extension, or by the type that extension resolves to, which
 * also covers the formats' less common spellings (`.pps`, `.dot`, `.xlt`).
 * A name with no extension is none, whatever it spells: `pages`, `key`, or
 * a dotfile with no stem (`.doc`).
 */
export function isOfficeDocument(filePath: string): boolean {
  const extension = getExtensionLowercase(filePath);
  return (
    extension !== '' &&
    (OFFICE_EXTENSIONS.includes(extension) ||
      OFFICE_MIME_TYPES.has(getMimeType(filePath) ?? ''))
  );
}
