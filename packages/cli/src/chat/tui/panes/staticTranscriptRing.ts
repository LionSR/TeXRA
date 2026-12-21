// The terminal retains only a bounded tail of finalized entries. React owns
// one such tail for the conversation on screen.

import type { Signal } from '@lit-labs/signals';
import type { ApprovalPolicy } from '@texra-ai/worldline/schemas';

import {
  keepsTranscriptRows,
  type ConversationRows,
} from '../state/transcript';
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';

import {
  isRenderableTranscriptEntry,
  scrollbackEnd,
} from './transcriptEntries';
import {
  type TranscriptEntryLayout,
  transcriptEntryLayout,
  transcriptEntryLayoutRows,
} from './transcriptEntryLayout';

/** What the full header prints of the process the chat runs in. */
export interface ChatProcessFacts {
  readonly cwd: string;
  readonly version: string;
  /** The policy the chat launches with, read as it stands now. */
  readonly approvalPolicy: () => ApprovalPolicy;
}

type StaticTranscriptItem =
  | {
      readonly kind: 'header';
      readonly compact: boolean;
      readonly identityLine: string;
      readonly processFacts: ChatProcessFacts;
    }
  | {
      readonly kind: 'entry';
      /** The full row belongs to the source. Keep just its visible layout. */
      readonly index: number;
      readonly row: WeakRef<TranscriptRow>;
      readonly layout: TranscriptEntryLayout;
    };

/** What the terminal's scrollback shows, and where it was printed from. */
interface Scrollback extends Tail {
  /** The known origin the printed items start from. A new origin clears the
   *  terminal and reprints `items` (the `<Static>` key); everything printed
   *  under one origin is append-only. */
  readonly origin: number;
  /** The layout width `totals` were measured under. */
  readonly layoutWidth: number | undefined;
  /** The source rows printed or passed over. A new tail leaves the
   * already checked prefix in place. */
  readonly printedThrough: number;
  readonly checked: WeakRef<ConversationRows> | undefined;
}

/** Above either limit, return to three quarters of both. Keep the header
 * and the newest row even when one of them exceeds the budget alone. */
const ROW_LIMIT = 2_000;
const BYTE_LIMIT = 1024 * 1024;

interface Size {
  readonly rows: number;
  readonly bytes: number;
}

/** Rows include both margins before adjacent separators collapse. */
type Measured = StaticTranscriptItem &
  Size & {
    readonly top: number;
    readonly bottom: number;
  };

interface Tail {
  /** Rows before this position fell outside the terminal's budget. */
  readonly firstRow: number;
  readonly items: readonly Measured[];
  readonly totals: Size;
}

const EMPTY_TOTALS: Size = Object.freeze({ rows: 0, bytes: 0 });

const FULL_SESSION_HEADER_ROWS = 4;
const COMPACT_SESSION_HEADER_ROWS = 1;

/**
 * Append the printable rows in [from, through). Measure newest first:
 * once those alone exceed a limit, the older ones cannot survive the trim.
 * Read the old tail's saved sizes, so a change of width is the only reason
 * to lay out an entry again.
 *
 * Adjacent margins `a` and `b` together take max(a, b) rows. When joining
 * two blocks their separate heights therefore overcount by min(a, b).
 * Removing the first entry restores exactly that overlap with its successor.
 * The header has no bottom margin.
 */
function appendRows(
  held: Tail,
  source: ConversationRows,
  from: number,
  through: number,
  width: number,
): Tail {
  const newest: Measured[] = [];
  let rows = 0;
  let bytes = 0;
  for (let i = through - 1; i >= from; i -= 1) {
    const entry = source.rowAt(i);
    if (!isRenderableTranscriptEntry(entry)) continue;
    const layout = transcriptEntryLayout(entry, { mode: 'printed', width });
    let size = Buffer.byteLength(layout.note ?? '');
    for (const line of layout.lines) size += Buffer.byteLength(line);
    const item: Measured = {
      kind: 'entry',
      index: i,
      row: new WeakRef(entry),
      layout,
      rows: transcriptEntryLayoutRows(layout),
      bytes: size,
      top: layout.marginTopRows,
      bottom: layout.marginBottomRows,
    };
    rows += item.rows - Math.min(item.bottom, newest.at(-1)?.top ?? 0);
    bytes += size;
    newest.push(item);
    // Keep at least one entry on either side of a trim, including when
    // the newest one alone is oversized.
    if (newest.length > 1 && (rows > ROW_LIMIT || bytes > BYTE_LIMIT)) break;
  }
  rows +=
    held.totals.rows -
    Math.min(held.items.at(-1)?.bottom ?? 0, newest.at(-1)?.top ?? 0);
  bytes += held.totals.bytes;
  const items = newest.length
    ? [...held.items, ...newest.reverse()]
    : held.items;
  const start = items[0]?.kind === 'header' ? 1 : 0;
  let keep = start;
  if (rows > ROW_LIMIT || bytes > BYTE_LIMIT) {
    while (
      keep + 1 < items.length &&
      (rows > ROW_LIMIT * 0.75 || bytes > BYTE_LIMIT * 0.75)
    ) {
      const dropped = items[keep++];
      rows -= dropped.rows - Math.min(dropped.bottom, items[keep].top);
      bytes -= dropped.bytes;
    }
  }
  const removed = items[keep - 1];
  return {
    firstRow: removed?.kind === 'entry' ? removed.index + 1 : held.firstRow,
    items:
      keep === start ? items : [...items.slice(0, start), ...items.slice(keep)],
    totals: { rows, bytes },
  };
}

export const EMPTY_SCROLLBACK: Scrollback = Object.freeze({
  origin: 0,
  firstRow: 0,
  items: Object.freeze([]),
  totals: EMPTY_TOTALS,
  layoutWidth: undefined,
  printedThrough: 0,
  checked: undefined,
});

/** A new revision remounts the transcript after /clear or terminal resume. */
export interface ChatScrollback {
  readonly processFacts: ChatProcessFacts;
  readonly revision: Signal.State<number>;
}

interface ScrollbackInput {
  readonly maxRows?: number;
  readonly processFacts: ChatProcessFacts;
  readonly source: ConversationRows;
  /** A child agent's header waits until the view has its model. */
  readonly identityLine: string | undefined;
  readonly width: number;
}

/**
 * Retain only finalized rows under a single scrollback owner. Replacing a
 * source, trimming its prefix or inserting a header requires a new origin.
 * A bare width change already repaints through Ink's resize path.
 */
export function advanceScrollback(
  current: Scrollback,
  { identityLine, maxRows, processFacts, source, width }: ScrollbackInput,
): Scrollback {
  const checked = current.checked?.deref();
  // Streaming changes the tail. An append preserves the earlier entries
  // if the notices did not move. Otherwise check the retained rows: even
  // a replacement deep in a group can leave the last row unchanged.
  const samePrefix =
    current.printedThrough === 0 ||
    (checked !== undefined &&
      keepsTranscriptRows(checked, source, current.printedThrough));
  let fresh = source.finalRows < current.printedThrough;
  if (!fresh && !samePrefix) {
    // Even a row skipped for being invisible can become visible.
    let at = current.items[0]?.kind === 'header' ? 1 : 0;
    for (let i = current.firstRow; i < current.printedThrough; i++) {
      const row = source.rowAt(i);
      const item = current.items[at];
      if (item?.kind === 'entry' && item.index === i) {
        fresh = item.row.deref() !== row;
        at++;
      } else fresh = isRenderableTranscriptEntry(row);
      if (fresh) break;
    }
  }
  const prior = fresh ? EMPTY_SCROLLBACK : current;
  let origin = current.origin + (fresh ? 1 : 0);
  let tail: Tail = prior;
  const header = prior.items[0]?.kind === 'header' ? prior.items[0] : undefined;
  if (!header && identityLine === undefined)
    return fresh ? { ...prior, origin, layoutWidth: width } : current;

  const first = prior.items[header ? 1 : 0];
  if (first?.kind === 'entry' && width !== prior.layoutWidth) {
    tail = appendRows(
      {
        firstRow: prior.firstRow,
        items: header ? [header] : [],
        totals: header ?? EMPTY_TOTALS,
      },
      source,
      first.index,
      prior.printedThrough,
      width,
    );
  }

  if (!header && identityLine !== undefined) {
    const compact = maxRows !== undefined && maxRows < FULL_SESSION_HEADER_ROWS;
    const rows = compact
      ? COMPACT_SESSION_HEADER_ROWS
      : FULL_SESSION_HEADER_ROWS;
    if (maxRows === undefined || tail.totals.rows + rows <= maxRows) {
      // The fixed estimate covers the wordmark and its styling.
      const bytes =
        Buffer.byteLength(identityLine) +
        Buffer.byteLength(processFacts.cwd) +
        Buffer.byteLength(processFacts.version) +
        64;
      tail = {
        firstRow: tail.firstRow,
        items: [
          {
            kind: 'header',
            compact,
            identityLine,
            processFacts,
            rows,
            bytes,
            top: 0,
            bottom: 0,
          },
          ...tail.items,
        ],
        totals: {
          rows: tail.totals.rows + rows,
          bytes: tail.totals.bytes + bytes,
        },
      };
      if (prior.items.length > 0) origin += 1;
    }
  }

  const from = prior.printedThrough;
  const through = scrollbackEnd(source, from);
  if (through > from || (!header && tail.items[0]?.kind === 'header')) {
    tail = appendRows(tail, source, from, through, width);
    if (!fresh && tail.firstRow !== prior.firstRow) origin += 1;
  }
  if (
    !fresh &&
    samePrefix &&
    tail.items === current.items &&
    width === current.layoutWidth &&
    through === current.printedThrough
  )
    return current;
  return {
    origin,
    firstRow: tail.firstRow,
    items: tail.items,
    totals: tail.totals,
    layoutWidth: width,
    printedThrough: through,
    checked: new WeakRef(source),
  };
}
