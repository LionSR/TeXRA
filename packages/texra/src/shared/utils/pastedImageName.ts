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

/** Only shorten generated names, not an attachment such as pasted_notes.pdf. */
export const isGeneratedImageName = (name: string): boolean =>
  isPastedImage(name) &&
  /^[0-9]+_[a-f0-9]{6}[.][a-z0-9]+$/i.test(name.slice(PASTED_PREFIX.length));

/** The chip a window's draft carries for an attached image: its label in
 *  brackets. The composer inserts it on paste and keeps the image while the
 *  text still holds it. */
export const imageChip = (label: string): string => `[${label}]`;

/** A draft image's chip in the composer's text: its own `[Image #N]` when
 *  the composer named it, else its file name in brackets (a fork's stored
 *  media). */
export const draftImageChip = (image: {
  readonly fileName: string;
  readonly chip?: string;
}): string => image.chip ?? imageChip(image.fileName);

/** The next free `[Image #N]` number in a draft's text. */
export function nextImageNumber(text: string): number {
  let next = 1;
  for (const match of text.matchAll(/\[Image #(\d+)\]/g)) {
    next = Math.max(next, Number.parseInt(match[1], 10) + 1);
  }
  return next;
}

/**
 * The image chip immediately before (`backward`) or at (`forward`) the
 * caret, as its range in `text`; undefined when the caret is beside ordinary
 * text. */
export function imageChipAt(
  text: string,
  cursor: number,
  direction: 'backward' | 'forward',
): { readonly start: number; readonly end: number } | undefined {
  const segment =
    direction === 'backward' ? text.slice(0, cursor) : text.slice(cursor);
  const match =
    direction === 'backward'
      ? segment.match(/\[Image #\d+\]$/)
      : segment.match(/^\[Image #\d+\]/);
  if (match === null) return undefined;
  return direction === 'backward'
    ? { start: cursor - match[0].length, end: cursor }
    : { start: cursor, end: cursor + match[0].length };
}

/**
 * Renumber image chips in `text` to `[Image #1]..` in text order, after an
 * edit removed one, and return the images carrying the new chips.
 */
export function renumberImageChips<
  Image extends { readonly fileName: string; readonly chip?: string },
>(
  text: string,
  images: readonly Image[],
): { readonly text: string; readonly images: readonly Image[] } {
  if (images.length === 0) return { text, images };
  const byChip = new Map(images.map((image) => [draftImageChip(image), image]));
  const renamed = new Map<string, string>();
  let count = 0;
  const nextText = text.replace(/\[Image #\d+\]/g, (chip) => {
    if (!byChip.has(chip)) return chip;
    const next = imageChip(`Image #${++count}`);
    if (next !== chip) renamed.set(chip, next);
    return next;
  });
  if (renamed.size === 0) return { text, images };
  return {
    text: nextText,
    images: images.map((image) => {
      const chip = draftImageChip(image);
      const next = renamed.get(chip);
      return next === undefined ? image : { ...image, chip: next };
    }),
  };
}
