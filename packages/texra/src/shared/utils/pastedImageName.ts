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

const IMAGE_CHIP = /\[Image #[1-9]\d*\]/g;

/** Distinct labels in reading order, including literals with no attachment. */
export const imageChips = (text: string) => new Set(text.match(IMAGE_CHIP));

/** Skip labels that are already part of the text. */
export function nextImageNumber(
  used: ReadonlySet<string>,
  candidate: number,
): number {
  while (used.has(imageChip(candidate))) candidate++;
  return candidate;
}

/** A deletion beside an attached image removes its entire reference.
 *  Text that only looks like a reference stays editable by character. */
export function deleteImageChip(
  text: string,
  cursor: number,
  direction: 'backward' | 'forward',
  hasImage: (reference: string) => boolean,
): { readonly value: string; readonly cursor: number } | undefined {
  const backward = direction === 'backward';
  if (backward ? text[cursor - 1] !== ']' : text[cursor] !== '[') return;
  const start = backward ? text.lastIndexOf('[', cursor - 1) : cursor;
  const end = backward ? cursor : text.indexOf(']', cursor) + 1;
  if (start < 0 || end <= start) return;
  if (!hasImage(text.slice(start, end))) return;
  return { value: text.slice(0, start) + text.slice(end), cursor: start };
}

/**
 * Determine the numbering from the complete draft. The same replacements
 * apply to the visible text, the contents of each long paste and any prefix
 * ending at the caret. A replacement must never match its own result, and no
 * label in `taken` is given out.
 */
export function renumberImageChips<
  Image extends { readonly reference: string },
>(text: string, images: readonly Image[], taken: Iterable<string> = []) {
  const byReference = new Map(images.map((image) => [image.reference, image]));
  const labels = imageChips(text);
  const reserved = new Set(taken);
  for (const label of labels) if (!byReference.has(label)) reserved.add(label);
  const kept: Image[] = [];
  const renamed = new Map<string, string>();
  let number = 1;
  for (const label of labels) {
    const image = byReference.get(label);
    if (!image) continue;
    number = nextImageNumber(reserved, number);
    const reference = imageChip(number++);
    if (reference !== label) renamed.set(label, reference);
    kept.push(reference === label ? image : { ...image, reference });
  }
  for (const image of images) {
    if (!labels.has(image.reference) && text.includes(image.reference))
      kept.push(image);
  }
  return {
    images: kept,
    rewrite: (value: string) =>
      renamed.size === 0
        ? value
        : value.replaceAll(IMAGE_CHIP, (label) => renamed.get(label) ?? label),
  };
}
