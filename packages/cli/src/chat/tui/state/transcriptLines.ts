// Both readers need the exact line count, but only the lines on screen.

import { Chunk } from 'effect';
import { useMemo, useState } from 'react';

import type { TranscriptRows } from './transcript';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import { isRenderableTranscriptEntry } from '../panes/transcriptEntries';
import { transcriptEntryLines } from '../panes/transcriptEntryLayout';

interface EntryLinesMemo {
  readonly cols: number;
  readonly lines: readonly string[];
}

// A replaced row takes its layout with it. Reopening at the same width
// still has the wrapped lines of every unchanged row.
const entryLinesCache = new WeakMap<TranscriptRow, EntryLinesMemo>();

interface Layout {
  readonly lines: Chunk.Chunk<string>;
  readonly previous: TranscriptRow['kind'] | undefined;
  readonly compact: boolean;
  readonly rows: readonly TranscriptRow[];
  readonly cols: number;
}

/** A tool stays attached to its prompt, as do adjacent compact tool calls.
 *  Append all the new rows as a single chunk, preserving earlier lines. */
function appendRows(
  prefix: Layout | undefined,
  rows: readonly TranscriptRow[],
  from: number,
  cols: number,
): Layout {
  const lines: string[] = [];
  let previous = prefix?.previous;
  let compact = prefix?.compact ?? false;
  for (let i = from; i < rows.length; i++) {
    const entry = rows[i];
    let memo = entryLinesCache.get(entry);
    if (!memo || memo.cols !== cols) {
      const wrapped = isRenderableTranscriptEntry(entry)
        ? transcriptEntryLines(entry, 'reader', cols)
        : [];
      memo = { cols, lines: wrapped };
      entryLinesCache.set(entry, memo);
    }
    if (!memo.lines.length) continue;
    const nextCompact = entry.kind === 'tool' && memo.lines.length === 1;
    const attached =
      (previous === 'user' && entry.kind === 'tool') ||
      (compact && nextCompact);
    if (previous && !attached) lines.push('');
    for (const line of memo.lines) lines.push(line);
    previous = entry.kind;
    compact = nextCompact;
  }
  const added = Chunk.fromArrayUnsafe(lines);
  return {
    rows,
    cols,
    lines: prefix ? Chunk.appendAll(prefix.lines, added) : added,
    previous,
    compact,
  };
}

/** Streaming replaces only the tail. A new transcript, a notice or a
 *  resumed tool can also change an earlier entry. Check identities before
 *  appending to the saved layout. */
export function useTranscriptLines(
  { before, tail }: TranscriptRows,
  cols: number,
): Chunk.Chunk<string> {
  const [held, setHeld] = useState<Layout>();
  const prefix = useMemo(() => {
    const rows = Chunk.toReadonlyArray(before);
    if (
      held?.cols === cols &&
      (held.rows === rows ||
        (held.rows.length <= rows.length &&
          held.rows.every((row, i) => row === rows[i])))
    ) {
      if (held.rows.length === rows.length) return held;
      return appendRows(held, rows, held.rows.length, cols);
    }
    return appendRows(undefined, rows, 0, cols);
  }, [held, before, cols]);
  if (prefix !== held) setHeld(prefix);
  return useMemo(
    () => appendRows(prefix, Chunk.toReadonlyArray(tail), 0, cols).lines,
    [prefix, tail, cols],
  );
}
