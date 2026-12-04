// Slash command palette: pick with arrow keys + Enter or Tab. Esc reaches the
// input bar's text input, whose escape edit clears the slash and closes it.

import { Number as Num } from 'effect';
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
import {
  useSlashContext,
  type SlashCommand,
  type SlashPickIntent,
} from './slashRegistry';

interface SlashPaletteProps {
  /** The current input value (excluding the leading `/`, after the slash). */
  readonly query: string;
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

interface SlashPaletteWindow {
  readonly start: number;
  readonly end: number;
  readonly hiddenBefore: number;
  readonly hiddenAfter: number;
}

// Highlight stepping is every list's (`@ui/wa/listInteraction`). The window
// below stays local: scrolling through the middle of a long list shows one
// fewer row than at the edges, on purpose, so both overflow markers ("… N
// previous rows" / "… N more rows") can be visible at once — unlike `Select`'s simple
// centered `visibleSelectRange`.
function slashPaletteWindow({
  highlight,
  itemCount,
}: {
  readonly highlight: number;
  readonly itemCount: number;
}): SlashPaletteWindow {
  if (itemCount <= 0) {
    return { start: 0, end: 0, hiddenBefore: 0, hiddenAfter: 0 };
  }

  const visibleAtEdge = Num.clamp(itemCount, {
    minimum: 1,
    maximum: MAX_VISIBLE_COMMANDS,
  });
  if (itemCount <= visibleAtEdge) {
    return { start: 0, end: itemCount, hiddenBefore: 0, hiddenAfter: 0 };
  }

  const clamped = clampListIndex(highlight, itemCount);
  if (clamped < visibleAtEdge) {
    return {
      start: 0,
      end: visibleAtEdge,
      hiddenBefore: 0,
      hiddenAfter: itemCount - visibleAtEdge,
    };
  }

  const bottomStart = itemCount - visibleAtEdge;
  if (clamped >= bottomStart) {
    return {
      start: bottomStart,
      end: itemCount,
      hiddenBefore: bottomStart,
      hiddenAfter: 0,
    };
  }

  const visibleInMiddle = Math.max(1, visibleAtEdge - 1);
  const centerOffset = Math.floor(visibleInMiddle / 2);
  const start = Num.clamp(clamped - centerOffset, {
    minimum: 1,
    maximum: itemCount - visibleInMiddle - 1,
  });
  const end = start + visibleInMiddle;
  return {
    start,
    end,
    hiddenBefore: start,
    hiddenAfter: itemCount - end,
  };
}

/**
 * The palette owns ↑/↓ only while it presents a real choice. With a single
 * match (e.g. a fully typed command name) the arrows must keep doing input
 * history recall in the text input, which shares the same keystrokes.
 */
export function slashPaletteOwnsArrows(matchCount: number): boolean {
  return matchCount > 1;
}

function slashPaletteEnterHintAction(
  command: SlashCommand | undefined,
): string {
  return command?.formComponent ? 'open' : 'run';
}

function slashPaletteCommandLabelWidth(
  commands: readonly SlashCommand[],
): number {
  return commands.reduce(
    (width, command) =>
      Math.max(width, `  /${command.name}`.length + COMMAND_DESCRIPTION_GAP),
    0,
  );
}

export function SlashPalette(
  props: SlashPaletteProps,
): React.JSX.Element | null {
  const matches = useSlashContext().commands.match(props.query);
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
  const window = slashPaletteWindow({ highlight, itemCount: matchCount });
  const visible = matches.slice(window.start, window.end);
  const highlightedCommand = matches[highlight];
  const commandLabelWidth = slashPaletteCommandLabelWidth(visible);

  return (
    <BorderedPanel
      borderStyle="single"
      color={COLOR_HINT}
      footer={
        <KeyHints
          hints={[
            { key: 'Tab', action: 'complete' },
            ...(slashPaletteOwnsArrows(matchCount) ? [NAVIGATE_HINT] : []),
            {
              key: 'Enter',
              action: slashPaletteEnterHintAction(highlightedCommand),
            },
            CLOSE_HINT,
          ]}
        />
      }
    >
      {window.hiddenBefore > 0 ? (
        <Box paddingLeft={2}>
          <Text dimColor wrap="truncate-end">
            {previousRowsText(window.hiddenBefore)}
          </Text>
        </Box>
      ) : null}
      {visible.map((cmd, offset) => {
        const i = window.start + offset;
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
      {window.hiddenAfter > 0 ? (
        <Box paddingLeft={2}>
          <Text dimColor wrap="truncate-end">
            {moreRowsText(window.hiddenAfter)}
          </Text>
        </Box>
      ) : null}
    </BorderedPanel>
  );
}
