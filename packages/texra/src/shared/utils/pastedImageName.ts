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

/** A deletion beside an attached image removes its entire reference.
 *  Text that only looks like a reference stays editable by character. */
export function deleteImageChip(
  text: string,
  cursor: number,
  direction: 'backward' | 'forward',
  hasImage: (id: number) => boolean,
): { readonly value: string; readonly cursor: number } | undefined {
  const backward = direction === 'backward';
  if (backward ? text[cursor - 1] !== ']' : text[cursor] !== '[') return;
  const start = backward ? text.lastIndexOf('[', cursor - 1) : cursor;
  const end = backward ? cursor : text.indexOf(']', cursor) + 1;
  if (start < 0 || end <= start) return;
  const match = /^\[Image #([1-9]\d*)\]$/.exec(text.slice(start, end));
  if (!match || !hasImage(Number(match[1]))) return;
  return { value: text.slice(0, start) + text.slice(end), cursor: start };
}

/**
 * Keep each referenced image once in reading order. Sending and later
 * forking the message must preserve which picture each reference names.
 */
export function renumberImageChips<
  Image extends { readonly reference: string },
>(
  text: string,
  images: readonly Image[],
  cursor: number,
): {
  readonly text: string;
  readonly images: readonly Image[];
  readonly cursor: number;
} {
  if (images.length === 0) return { text, images, cursor };
  const byChip = new Map(images.map((image) => [image.reference, image]));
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
    kept.push(next === chip ? image : { ...image, reference: next });
  }
  for (const image of images) {
    if (!chips.has(image.reference) && text.includes(image.reference))
      kept.push(image);
  }
  if (renamed.size === 0) return { text, images: kept, cursor };
  // Replacement offsets refer to the original text. Only references before
  // the caret can shift it, for example when #10 becomes #1.
  let position = cursor;
  const value = text.replaceAll(
    IMAGE_CHIP,
    (chip, _digits: string, start: number) => {
      const next = renamed.get(chip) ?? chip;
      if (start + chip.length <= cursor) position += next.length - chip.length;
      return next;
    },
  );
  return { text: value, images: kept, cursor: position };
}
