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
  rows: Chunk.Chunk<TranscriptRow>,
  cols: number,
): Layout {
  const lines: string[] = [];
  let previous = prefix?.previous;
  let compact = prefix?.compact ?? false;
  // The iterator materializes the entire slice of source rows.
  for (let index = 0; index < rows.length; index++) {
    const entry = Chunk.getUnsafe(rows, index);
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

const sameEntries = Chunk.makeEquivalence<TranscriptRow>((a, b) => a === b);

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
  const { before, tail } = source;
  const [held, setHeld] = useState<Prefix>();
  const prefix = useMemo(() => {
    if (held?.cols === cols) {
      const earlier = held.source.before;
      const kept = keepsTranscriptRows(held.source, source, earlier.length);
      if (kept || sameEntries(earlier, Chunk.take(before, earlier.length))) {
        // After a full comparison, remember the checked source so a
        // trailing notice cannot force another comparison per fragment.
        if (earlier.length === before.length)
          return kept ? held : { ...held, source };
        return {
          ...appendRows(held, Chunk.drop(before, earlier.length), cols),
          source,
          cols,
        };
      }
    }
    return { ...appendRows(undefined, before, cols), source, cols };
  }, [held, source, before, cols]);
  if (prefix !== held) setHeld(prefix);
  return useMemo(
    () => appendRows(prefix, tail, cols).lines,
    [prefix, tail, cols],
  );
}
