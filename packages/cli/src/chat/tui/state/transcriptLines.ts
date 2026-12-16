// Both readers need the exact line count, but only the lines on screen.

import { Chunk } from 'effect';
import { useMemo, useState } from 'react';

import type { DisplayLines } from '../render/ansiMarkdown';
import { extendsTranscriptRows, type TranscriptRows } from './transcript';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import { isRenderableTranscriptEntry } from '../panes/transcriptEntries';
import { transcriptEntryLines } from '../panes/transcriptEntryLayout';

// A replaced row takes its layout with it. Reopening at the same width
// reuses the lines. A new width can still use the rendered Markdown body.
const entryLinesCache = new WeakMap<TranscriptRow, DisplayLines>();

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
  for (const entry of rows) {
    let memo = entryLinesCache.get(entry);
    if (!memo || memo.columns !== cols) {
      memo = isRenderableTranscriptEntry(entry)
        ? transcriptEntryLines(entry, 'reader', cols, memo)
        : { columns: cols, lines: [] };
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
      if (
        extendsTranscriptRows(held.source, source) ||
        sameEntries(earlier, Chunk.take(before, earlier.length))
      ) {
        if (earlier.length === before.length) return held;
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
