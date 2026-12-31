// Clipboard-image extraction for the composer's paste handler
// (`SessionComposer`). Browser-only: relies on File/DataTransfer and has no
// Node imports.

import * as Base64 from 'effect/encoding/Base64';

import { ensureError } from '@texra-ai/worldline/schemas';
import { FILE_HANDLING_RULES } from '@texra/common/files/fileHandlingRules';

/** The extension each pasted type is stored under. */
const IMAGE_MIME_TYPES: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/tiff': 'tiff',
  'image/tif': 'tiff',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/pjpeg': 'jpg',
  'image/x-png': 'png',
};

/**
 * Image files present on a paste event, each with its MIME type and the
 * extension it is stored under: `undefined` for a type no message may attach,
 * by the rule the file picker and a drop follow.
 */
export function clipboardImageFiles(
  event: ClipboardEvent,
): Array<{ file: File; type: string; extension: string | undefined }> {
  const items = [...(event.clipboardData?.items ?? [])];
  return items.flatMap((item) => {
    if (!item.type.startsWith('image/')) return [];
    const file = item.getAsFile();
    if (!file) return [];
    const extension = IMAGE_MIME_TYPES[item.type];
    const attachable =
      extension !== undefined &&
      FILE_HANDLING_RULES.included.media.includes(`.${extension}`);
    return [
      { file, type: item.type, extension: attachable ? extension : undefined },
    ];
  });
}

/** A pasted file's base64 (no data-URL prefix), or why it could not be read. */
type ClipboardImageRead =
  | { readonly ok: true; readonly base64: string }
  | { readonly ok: false; readonly error: Error };

/** Read a File to base64. A failure carries its cause for the caller to show. */
export async function readFileAsBase64(
  file: File,
): Promise<ClipboardImageRead> {
  try {
    const base64 = Base64.encode(new Uint8Array(await file.arrayBuffer()));
    return base64
      ? { ok: true, base64 }
      : { ok: false, error: new Error('The image held no readable data.') };
  } catch (error) {
    // A clipboard-owned File can become unreadable before it is read. That
    // attachment fails with its cause, while the paste event and other files
    // continue.
    return { ok: false, error: ensureError(error) };
  }
}
