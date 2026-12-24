import { formatCount } from '@utils/text/stringUtils';

/** Append `chunk` to `current` and keep at most `maxChars` UTF-16 code
 *  units, truncating at the head. The cap holds on `current` itself, so an
 *  oversized starting value is trimmed even when `chunk` is empty. */
export function appendTail(
  current: string,
  chunk: string,
  maxChars: number,
): string {
  const safeMaxChars = Math.max(0, maxChars);
  const combined = current + chunk;
  if (combined.length <= safeMaxChars) return combined;
  let cut = combined.length - safeMaxChars;
  // Don't slice in the middle of a surrogate pair — the low half (DC00..DFFF)
  // alone is a ?-rendering invalid code point.
  const code = combined.charCodeAt(cut);
  if (code >= 0xdc00 && code <= 0xdfff) cut += 1;
  return combined.slice(cut);
}

// Append `chunk` to `current` and keep at most `maxChars` UTF-16 code units,
// truncating at the tail (the opposite of appendTail). Once the cap is
// reached the head is frozen — later chunks are dropped — so this captures
// the *first* N characters ever seen, not a sliding window. A cut that would
// split a surrogate pair stops one short of the cap, which a later call
// cannot tell from a head that has not reached it: a caller appending chunk
// by chunk stops once its head is shorter than what it has seen
// (`headTail` below does).

export function appendHead(
  current: string,
  chunk: string,
  maxChars: number,
): string {
  const safeMaxChars = Math.max(0, maxChars);
  // Once `current` is already at (or past) the cap, freeze it — don't grow
  // further with `chunk` — but still enforce the cap on `current` itself so
  // the "at most maxChars" invariant holds even for a caller that hands in an
  // oversized starting value.
  const combined =
    current.length >= safeMaxChars || !chunk ? current : current + chunk;
  if (combined.length <= safeMaxChars) return combined;
  let cut = safeMaxChars;
  // Don't slice in the middle of a surrogate pair — the low half (DC00..DFFF)
  // alone is a ?-rendering invalid code point. Clamp to 0 so a leading low
  // surrogate at maxChars=0 cannot push the cut negative (slice(0, -1) would
  // return the wrong content instead of an empty string).
  const code = combined.charCodeAt(cut);
  if (code >= 0xdc00 && code <= 0xdfff) cut = Math.max(0, cut - 1);
  return combined.slice(0, cut);
}

/** A {@link headTail} window as read: the stream's first characters, the
 *  last ones after them, and how many fell between the two. With nothing
 *  elided, `head + tail` is the whole stream. */
interface HeadTailText {
  readonly head: string;
  readonly tail: string;
  readonly elided: number;
}

/**
 * A stream's first `head` and last `tail` characters, kept as it arrives so
 * a long output needs no buffer of its whole text. Each append returns
 * the part of its chunk kept in the head. After the head fills the rest
 * passes through the rolling tail. A skip counts characters omitted from
 * the input and starts a fresh tail.
 */
export function headTail(budget: {
  readonly head: number;
  readonly tail: number;
}) {
  let head = '';
  let headOpen = true;
  let tail = '';
  let length = 0;
  return {
    append(chunk: string): string {
      length += chunk.length;
      const before = head.length;
      if (headOpen) {
        head = appendHead(head, chunk, budget.head);
        // A cut just before a surrogate pair can leave one position free.
        // Leave it free so no later chunk can move the cut.
        if (head.length < length) headOpen = false;
      }
      const added = head.length - before;
      tail += chunk.slice(added);
      // Trim in batches. With a stream of small writes, trimming on every
      // write would copy up to a whole window for each character.
      if (tail.length > 2 * budget.tail)
        tail = appendTail('', tail, budget.tail);
      return chunk.slice(0, added);
    },
    skip(chars: number): void {
      headOpen = false;
      length += chars;
      tail = '';
    },
    read(): HeadTailText {
      tail = appendTail('', tail, budget.tail);
      return { head, tail, elided: length - head.length - tail.length };
    },
  };
}

/** The note an excerpt shows where it left `elided` characters out: of a
 *  tool result, of a command's `stream`, or where a capped process log left
 *  part of a stream out. A text cut for length where a model reads it says so,
 *  with this note unless its own view states what it leaves out. */
export const elidedNote = (elided: number, stream?: string): string =>
  `[... ${formatCount(elided)} characters elided${stream === undefined ? '' : ` from ${stream}`} ...]`;

/** `text` whole when it fits in `maxChars`, else its first `maxChars`
 *  characters (never half a surrogate pair) followed by the note of how
 *  many it leaves out, `[... N characters elided ...]`. */
export function headExcerpt(text: string, maxChars: number): string {
  const head = appendHead('', text, maxChars);
  return head.length === text.length
    ? text
    : `${head} ${elidedNote(text.length - head.length)}`;
}
