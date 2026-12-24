/**
 * Untruncated text, and the head/tail elision a host applies to it.
 *
 * Every text a transcript row carries is complete. A host that cannot show
 * all of it picks a head/tail budget at paint time and calls
 * {@link elideText}, which counts the lines it hid ("+N lines") the same way
 * on every host. Nothing here knows about terminal columns — width is
 * applied by the painter, never by the model.
 */
import { Result } from 'effect';
import { Yaml } from 'effect/encoding';

import { countLines, splitContentLines } from '@utils/text/stringUtils';

/** One text-bearing field of a transcript row. */
export interface TranscriptText {
  /** The complete text, as the producer wrote it; a model or log text
   *  without the zero-width characters and blank lines it led with. */
  readonly full: string;
}

const EMPTY_TRANSCRIPT_TEXT: TranscriptText = { full: '' };

/** Whether a text paints nothing: it holds only whitespace and zero-width
 *  characters. The one test the row projector drops a text row by, and a
 *  painter applies after its own passes (a terminal's control-sequence
 *  strip). */
export function paintsNothing(text: string): boolean {
  return !/[^\s\u200B-\u200D]/.test(text);
}

/** `raw` as a row's text; an empty string is the one shared empty text. */
export function transcriptText(raw: string): TranscriptText {
  return raw ? { full: raw } : EMPTY_TRANSCRIPT_TEXT;
}

/** Head/tail line budget a host chooses for one paint. */
export interface TextBudget {
  readonly headLines: number;
  readonly tailLines: number;
}

/** What an elision keeps: the head and tail lines, and how many it hid. */
export interface ElidedText {
  readonly head: readonly string[];
  readonly tail: readonly string[];
  /** Lines between `head` and `tail`; zero when nothing was hidden. */
  readonly hiddenLines: number;
}

/**
 * Split a text into the lines a host will paint under its own budget. The
 * elision only ever removes whole lines from the middle, so the first and
 * last lines of an output stay visible at any budget.
 */
export function elideText(
  text: TranscriptText,
  budget: TextBudget,
): ElidedText {
  const headLines = Math.max(0, budget.headLines);
  const tailLines = Math.max(0, budget.tailLines);
  const limit = headLines + tailLines;
  const { full } = text;
  const hiddenLines =
    limit === Infinity ? 0 : countLines(full) - headLines - tailLines;
  if (hiddenLines <= 0) {
    return { head: splitContentLines(full), tail: [], hiddenLines: 0 };
  }

  // Include each retained line's own terminator. Split one string with an
  // empty line in place of the gap so that even a head-only or tail-only
  // result does not retain the discarded text via a substring. Fractional
  // budgets leave the rounding to Array.slice on the original lines.
  let visible = full;
  if (Number.isInteger(headLines) && Number.isInteger(tailLines)) {
    let start = 0;
    for (let i = 0; i < headLines; i += 1)
      start = full.indexOf('\n', start) + 1;
    let end = full.endsWith('\n') ? full.length - 1 : full.length;
    for (let i = 0; i < tailLines; i += 1)
      end = full.lastIndexOf('\n', end - 1);
    visible = full.slice(0, start) + '\n' + full.slice(end + 1);
  }
  const lines = splitContentLines(visible);
  return {
    head: lines.slice(0, headLines),
    tail: tailLines > 0 ? lines.slice(lines.length - tailLines) : [],
    hiddenLines,
  };
}

/** Serialization format {@link stringifyPayload} chose for a value. */
export type PayloadLanguage = 'yaml' | 'plaintext';

/** An untyped payload as {@link stringifyPayload} renders it. */
export interface PayloadText {
  readonly text: TranscriptText;
  readonly language: PayloadLanguage;
}

/**
 * Display projection of an untyped payload, with the format it was rendered
 * in so a host can syntax-highlight it. Strings pass through; everything else
 * becomes YAML, falling back to `String(value)` when the serializer refuses.
 */
export function stringifyPayload(value: unknown): PayloadText {
  if (value == null) {
    return { text: EMPTY_TRANSCRIPT_TEXT, language: 'plaintext' };
  }
  if (typeof value === 'string') {
    return { text: transcriptText(value), language: 'plaintext' };
  }
  // Transcript payloads are untyped external data, and YAML rejects a cyclic
  // value or one that is not data; such a value is shown as plain text.
  return Result.match(Yaml.stringify(value), {
    onSuccess: (serialized): PayloadText => ({
      text: transcriptText(serialized.trimEnd()),
      language: 'yaml',
    }),
    onFailure: (): PayloadText => ({
      text: transcriptText(String(value)),
      language: 'plaintext',
    }),
  });
}
