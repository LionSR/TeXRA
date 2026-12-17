// Both readers need the exact line count, but only the lines on screen.

import { Chunk } from 'effect';
import { useMemo, useState } from 'react';

import { keepsTranscriptRows, type TranscriptRows } from './transcript';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import { readerEntryLines } from '../panes/transcriptEntryLayout';

interface Layout {
  readonly lines: Chunk.Chunk<string>;
  readonly previous: TranscriptRow['kind'] | undefined;
  readonly compact: boolean;
}

/** A tool stays attached to its prompt, as do adjacent compact tool calls.
 *  Append all the new rows as a single chunk, preserving earlier lines. */
function appendRows(
  prefix: Layout | undefined,
  source: TranscriptRows,
  start: number,
  end: number,
  cols: number,
): Layout {
  const lines: string[] = [];
  let previous = prefix?.previous;
  let compact = prefix?.compact ?? false;
  for (let index = start; index < end; index++) {
    const entry = source.rowAt(index);
    const text = readerEntryLines(entry, cols);
    if (!text.length) continue;
    const nextCompact = entry.kind === 'tool' && text.length === 1;
    const attached =
      (previous === 'user' && entry.kind === 'tool') ||
      (compact && nextCompact);
    if (previous && !attached) lines.push('');
    for (const line of text) lines.push(line);
    previous = entry.kind;
    compact = nextCompact;
  }
  const added = Chunk.fromArrayUnsafe(lines);
  return {
    lines: prefix ? Chunk.appendAll(prefix.lines, added) : added,
    previous,
    compact,
  };
}

interface Prefix extends Layout {
  readonly source: TranscriptRows;
  readonly cols: number;
}

/** A notice, a resumed tool or a replacement can change an earlier entry.
 * Streamed text and appends leave the earlier layout intact. */
export function useTranscriptLines(
  source: TranscriptRows,
  cols: number,
): Chunk.Chunk<string> {
  const [held, setHeld] = useState<Prefix>();
  const prefix = useMemo(() => {
    if (held?.cols === cols && held.source.prefix <= source.prefix) {
      const count = held.source.prefix;
      const kept = keepsTranscriptRows(held.source, source, count);
      let matched = kept ? count : 0;
      while (
        matched < count &&
        held.source.rowAt(matched) === source.rowAt(matched)
      )
        matched++;
      if (matched === count) {
        // Remember the checked source so a trailing notice cannot force
        // another full comparison on every fragment.
        if (count === source.prefix) return kept ? held : { ...held, source };
        return {
          ...appendRows(held, source, count, source.prefix, cols),
          source,
          cols,
        };
      }
    }
    return {
      ...appendRows(undefined, source, 0, source.prefix, cols),
      source,
      cols,
    };
  }, [held, source, cols]);
  if (prefix !== held) setHeld(prefix);
  return useMemo(
    () => appendRows(prefix, source, source.prefix, source.length, cols).lines,
    [prefix, source, cols],
  );
}
