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

/** The visible reference to a pasted image in a draft. */
export const imageChip = (number: number): string => `[Image #${number}]`;

const IMAGE_CHIP = /\[Image #(\d+)\]/g;

/** Attachments follow the first appearance of each reference. The CLI
 *  shares its counter with text pastes, so the numbers can have gaps. */
export function imageChips(text: string) {
  const chips = new Set<string>();
  let next = 1;
  for (const match of text.matchAll(IMAGE_CHIP)) {
    chips.add(match[0]);
    next = Math.max(next, Number.parseInt(match[1], 10) + 1);
  }
  return { chips, next };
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
 * Keep each referenced image once in reading order. Sending and later
 * forking the message must preserve which picture each reference names.
 */
export function renumberImageChips<Image extends { readonly chip: string }>(
  text: string,
  images: readonly Image[],
): { readonly text: string; readonly images: readonly Image[] } {
  if (images.length === 0) return { text, images };
  const byChip = new Map(images.map((image) => [image.chip, image]));
  const { chips } = imageChips(text);
  const kept: Image[] = [];
  const renamed = new Map<string, string>();
  let count = 0;
  for (const chip of chips) {
    const image = byChip.get(chip);
    if (!image) continue;
    // Leave literal references with no attachment alone.
    let next = imageChip(++count);
    while (chips.has(next) && !byChip.has(next)) next = imageChip(++count);
    if (next !== chip) renamed.set(chip, next);
    kept.push(next === chip ? image : { ...image, chip: next });
  }
  for (const image of images) {
    if (!chips.has(image.chip) && text.includes(image.chip)) kept.push(image);
  }
  return {
    text:
      renamed.size === 0
        ? text
        : text.replaceAll(IMAGE_CHIP, (chip) => renamed.get(chip) ?? chip),
    images: kept,
  };
}
