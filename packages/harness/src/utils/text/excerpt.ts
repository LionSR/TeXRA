import { formatCount } from '@utils/text/stringUtils';

// A cut never leaves half a surrogate pair, which would render as an invalid
// character: it moves to leave the whole pair out.
const splitsPair = (text: string, at: number): boolean => {
  const code = text.charCodeAt(at);
  return at > 0 && code >= 0xdc00 && code <= 0xdfff;
};

/** The first `maxChars` UTF-16 code units of `text`, or one fewer. */
export function headOf(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return text.slice(0, splitsPair(text, maxChars) ? maxChars - 1 : maxChars);
}

/** The last `maxChars` UTF-16 code units of `text`, or one fewer. */
export function tailOf(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const cut = text.length - maxChars;
  return text.slice(splitsPair(text, cut) ? cut + 1 : cut);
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
      const kept = headOpen ? headOf(chunk, budget.head - head.length) : '';
      // A cut that spared a surrogate pair can leave one position free: the
      // head ends there, or a later chunk would fill it.
      if (kept.length < chunk.length) headOpen = false;
      head += kept;
      tail += chunk.slice(kept.length);
      // Trim in batches. With a stream of small writes, trimming on every
      // write would copy up to a whole window for each character.
      if (tail.length > 2 * budget.tail) tail = tailOf(tail, budget.tail);
      return kept;
    },
    skip(chars: number): void {
      headOpen = false;
      length += chars;
      tail = '';
    },
    read(): HeadTailText {
      tail = tailOf(tail, budget.tail);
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
  const head = headOf(text, maxChars);
  return head.length === text.length
    ? text
    : `${head} ${elidedNote(text.length - head.length)}`;
}
