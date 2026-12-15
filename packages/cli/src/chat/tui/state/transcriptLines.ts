// Flatten a stream's conversation entries into full-fidelity plain-text
// display lines. Unlike the finalized scrollback and the live region, this
// renders every tool-output line.

import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import { isRenderableTranscriptEntry } from '../panes/transcriptEntries';
import { fullTranscriptEntryLayout } from '../panes/transcriptEntryLayout';

interface EntryLinesMemo {
  readonly cols: number;
  readonly lines: readonly string[];
}

// Wrapped-line memo keyed by the immutable entry object. Entries are replaced
// (never mutated in place) when their content changes, so a hit is always
// current, and the WeakMap needs no eviction: a replaced/discarded entry takes
// its slot with it. Each reader needs only the current width.
const entryLinesCache = new WeakMap<TranscriptRow, EntryLinesMemo>();

/** Render the active slice into a flat line array with blank separators between
 *  substantial entries. Tool run rows stay attached to the prompt or
 *  adjacent compact tools so command-heavy traces do not waste vertical space. */
export function transcriptToLines(
  rows: readonly TranscriptRow[],
  cols: number,
): string[] {
  const out: string[] = [];
  let previous: TranscriptRow | undefined;
  let previousCompact = false;
  for (const entry of rows) {
    let memo = entryLinesCache.get(entry);
    if (!memo || memo.cols !== cols) {
      const lines = isRenderableTranscriptEntry(entry)
        ? fullTranscriptEntryLayout(entry, cols).lines
        : [];
      memo = { cols, lines };
      entryLinesCache.set(entry, memo);
    }
    const { lines } = memo;
    if (lines.length === 0) continue;
    const compact = entry.kind === 'tool' && lines.length === 1;
    const attached =
      (previous?.kind === 'user' && entry.kind === 'tool') ||
      (previousCompact && compact);
    if (previous && !attached) out.push('');
    // A single call's output can exceed the engine's argument limit.
    for (const line of lines) out.push(line);
    previous = entry;
    previousCompact = compact;
  }
  return out;
}
