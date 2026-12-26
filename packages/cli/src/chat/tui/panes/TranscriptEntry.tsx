// Per-entry Ink presentation. Geometry and text rows come from
// transcriptEntryLayout; this module adds only role-specific styling and rich
// widgets.

// Third-party imports
import { Result } from 'effect';
import { Box, Text } from 'ink';
import stringWidth from 'string-width';

// Local imports - CLI TUI rendering
import type { TranscriptRow } from '@cli/chat/tui/state/sessionView';
import { LinkedText } from '@cli/tui/ui/LinkedText';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import { COMPACTION_ACTIVITY_TONE } from '@ui/copy/runStatus';
import { ToolUseRow } from './ToolUseRow';
import {
  boundedTranscriptEntryLayout,
  type TranscriptEntryLayout,
} from './transcriptEntryLayout';

export function TranscriptEntry({
  entry,
  fillWidth,
  layout,
  maxRows,
  previousBottom,
}: {
  readonly entry: TranscriptRow;
  readonly fillWidth?: boolean;
  readonly layout: TranscriptEntryLayout;
  readonly maxRows?: number;
  readonly previousBottom?: number;
}): React.JSX.Element {
  if (entry.kind === 'tool') {
    return (
      <ToolUseRow maxRows={maxRows} toolRow={entry} width={layout.columns} />
    );
  }
  // The person's turns are full-width inverse bands in both static and live
  // panes. A message another run, a notice or the run's own note sent is
  // not the person's: it prints dim, under its sender.
  const own = entry.kind === 'user' && entry.sender === undefined;
  const received = entry.kind === 'user' && entry.sender !== undefined;
  const shouldFill = fillWidth === true || own;
  const lines = shouldFill
    ? layout.lines.map(
        (line) =>
          line + ' '.repeat(Math.max(0, layout.columns - stringWidth(line))),
      )
    : layout.lines;
  const paddingX = layout.inset / 2;
  const boxProps = {
    flexDirection: 'column' as const,
    marginBottom: layout.marginBottomRows,
    marginTop: Math.max(0, layout.marginTopRows - (previousBottom ?? 0)),
    paddingX,
  };

  let rowColor: string | undefined;
  if (entry.kind === 'error') {
    rowColor = TONE_PAINT.danger.color;
  } else if (entry.kind === 'compactionActivity') {
    rowColor = TONE_PAINT[COMPACTION_ACTIVITY_TONE[entry.status]].color;
  }

  const Body =
    entry.kind === 'assistant' ||
    (entry.kind === 'log' && entry.origin !== 'local')
      ? LinkedText
      : Text;
  return (
    <Box {...boxProps}>
      <Body
        color={rowColor}
        dimColor={
          received || (entry.kind === 'log' && entry.origin === 'local')
        }
        inverse={own}
      >
        {lines.join('\n')}
      </Body>
      {layout.note && <Text dimColor>{layout.note}</Text>}
    </Box>
  );
}

export function LiveTranscriptEntry({
  entry,
  layout: measured,
  maxRows,
}: {
  readonly entry: TranscriptRow;
  readonly layout: Result.Result<TranscriptEntryLayout, unknown>;
  readonly maxRows: number | undefined;
}): React.JSX.Element {
  const layout = Result.getOrThrow(measured);
  return (
    <TranscriptEntry
      maxRows={maxRows}
      entry={entry}
      fillWidth
      layout={
        entry.kind === 'tool' || maxRows === undefined
          ? layout
          : boundedTranscriptEntryLayout(layout, maxRows)
      }
    />
  );
}
