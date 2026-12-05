export const PASTED_DIR = 'pasted';

const PASTED_PREFIX = 'pasted_';

/** Generate a pasted-image filename: `pasted_<timestamp>_<rand>.<ext>`. */
export function generatePastedImageName(ext: string): string {
  return `${PASTED_PREFIX}${Date.now()}_${crypto.randomUUID().slice(0, 6)}.${ext}`;
}

/** Return whether a filename uses TeXRA's pasted-image prefix. */
export function isPastedImage(filename: string): boolean {
  return filename.startsWith(PASTED_PREFIX);
}

/** The chip a window's draft carries for an attached image: its file name in
 *  brackets. The composer inserts it on paste and keeps the image while the
 *  text still holds it. */
export const imageChip = (fileName: string): string => `[${fileName}]`;
