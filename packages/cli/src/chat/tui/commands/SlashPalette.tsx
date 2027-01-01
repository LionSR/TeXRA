// Slash command palette: pick with arrow keys + Enter or Tab. Esc reaches the
// input bar's text input, which clears the slash and closes it.

import { Box, Text, useInput } from 'ink';
import { useState, useEffect } from 'react';

import { isPlainReturnInput } from '@cli/tui/inputKeys';
import { moreRowsText, previousRowsText } from '@cli/tui/overflowText';
import {
  BorderedPanel,
  borderedPanelChromeRows,
} from '@cli/tui/ui/BorderedPanel';
import { CLOSE_HINT, KeyHints, NAVIGATE_HINT } from '@cli/tui/ui/KeyHints';
import { COLOR_HINT } from '@cli/tui/ui/colors';
import { POINTER } from '@cli/tui/ui/glyphs';
import { clampListIndex, nextListIndex } from '@ui/wa/listInteraction';
import type { SlashCommand, SlashPickIntent } from './slashRegistry';

interface SlashPaletteProps {
  readonly matches: readonly SlashCommand[];
  /** Accepted: caller should replace the input with the chosen command name. */
  readonly onPick: (command: SlashCommand, intent: SlashPickIntent) => void;
}

const MAX_VISIBLE_COMMANDS = 8;
/** Rows the palette takes at its tallest: the commands and one overflow
 *  marker (a second marker takes a command's row) inside the panel's border
 *  and one-row footer. */
export const SLASH_PALETTE_ROWS =
  borderedPanelChromeRows(1) + MAX_VISIBLE_COMMANDS + 1;

const COMMAND_DESCRIPTION_GAP = 2;

/** The range of commands drawn. The middle of a long list shows one fewer
 *  than its edges, so that both overflow markers fit. */
function slashPaletteWindow(
  highlight: number,
  itemCount: number,
): readonly [start: number, end: number] {
  if (itemCount <= MAX_VISIBLE_COMMANDS) return [0, itemCount];
  if (highlight < MAX_VISIBLE_COMMANDS) return [0, MAX_VISIBLE_COMMANDS];
  if (highlight >= itemCount - MAX_VISIBLE_COMMANDS)
    return [itemCount - MAX_VISIBLE_COMMANDS, itemCount];
  const start = highlight - Math.floor((MAX_VISIBLE_COMMANDS - 1) / 2);
  return [start, start + MAX_VISIBLE_COMMANDS - 1];
}

/**
 * The palette owns ↑/↓ only while it presents a real choice. With a single
 * match (e.g. a fully typed command name) the arrows must keep doing input
 * history recall in the text input, which shares the same keystrokes.
 */
export function slashPaletteOwnsArrows(matchCount: number): boolean {
  return matchCount > 1;
}

export function SlashPalette(
  props: SlashPaletteProps,
): React.JSX.Element | null {
  const { matches } = props;
  const [highlight, setHighlight] = useState(0);
  const matchCount = matches.length;

  // Whenever the match list resizes (user kept typing), clamp the cursor
  // so it doesn't point past the end.
  useEffect(() => {
    const clamped = clampListIndex(highlight, matchCount);
    if (clamped !== highlight) setHighlight(clamped);
  }, [matchCount, highlight]);

  useInput(
    (input, key) => {
      if (key.upArrow || key.downArrow) {
        if (!slashPaletteOwnsArrows(matchCount)) return;
        setHighlight((h) =>
          nextListIndex(key.upArrow ? 'previous' : 'next', h, matchCount),
        );
        return;
      }
      const returnPressed = isPlainReturnInput(input, key);
      if (returnPressed || key.tab) {
        const chosen = matches[highlight];
        // Tab always just fills the input so the user can keep editing (e.g.
        // add arguments); Enter runs the highlighted command immediately.
        // Form-mounting commands never reach the intent — `acceptSlashCommand`
        // opens the form first.
        if (chosen) props.onPick(chosen, returnPressed ? 'submit' : 'complete');
      }
    },
    { isActive: matchCount > 0 },
  );

  if (matchCount === 0) return null;
  const [start, end] = slashPaletteWindow(highlight, matchCount);
  const visible = matches.slice(start, end);
  const commandLabelWidth =
    Math.max(...visible.map(({ name }) => `  /${name}`.length)) +
    COMMAND_DESCRIPTION_GAP;

  return (
    <BorderedPanel
      color={COLOR_HINT}
      footer={
        <KeyHints
          hints={[
            { key: 'Tab', action: 'complete' },
            ...(slashPaletteOwnsArrows(matchCount) ? [NAVIGATE_HINT] : []),
            {
              key: 'Enter',
              action: matches[highlight]?.formComponent ? 'open' : 'run',
            },
            CLOSE_HINT,
          ]}
        />
      }
    >
      {start > 0 ? (
        <Box paddingLeft={2}>
          <Text dimColor wrap="truncate-end">
            {previousRowsText(start)}
          </Text>
        </Box>
      ) : null}
      {visible.map((cmd, offset) => {
        const i = start + offset;
        return (
          <Box key={cmd.name} flexDirection="row">
            <Box flexShrink={0} width={commandLabelWidth}>
              <Text color={i === highlight ? COLOR_HINT : undefined}>
                {i === highlight ? POINTER : ' '} /{cmd.name}
              </Text>
            </Box>
            <Box flexShrink={1}>
              <Text dimColor wrap="truncate-end">
                {cmd.description}
              </Text>
            </Box>
          </Box>
        );
      })}
      {end < matchCount ? (
        <Box paddingLeft={2}>
          <Text dimColor wrap="truncate-end">
            {moreRowsText(matchCount - end)}
          </Text>
        </Box>
      ) : null}
    </BorderedPanel>
  );
}
