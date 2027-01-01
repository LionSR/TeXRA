// Numbered select primitive for slash forms + future palettes.
//
// Renders each item with the shared POINTER glyph on the focused row and the
// TICK glyph on the currently-active value (see ./glyphs), as every list in
// the TUI does.
//
// `↑/↓` walks the rows, Enter calls `onSelect`, Esc calls `onCancel`. Items
// receive a single-key shortcut prefix so the row can be jumped to directly:
// `1`-`9` for the first nine rows, then `a`-`z` for rows 10-35.

// Third-party imports
import { Array as Arr, Number as Num } from 'effect';
import { Box, Text, useInput, useWindowSize } from 'ink';
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';

// Local imports - shared utilities
import { isPlainReturnInput } from '@cli/tui/inputKeys';
import { TypingAhead } from '@cli/tui/typingPause';
import {
  moreRowsText,
  previousRowsText,
  selectVisibleInlineOverflowText,
} from '@cli/tui/overflowText';

// Local imports - TUI input and presentation
import { COLOR_HINT } from './colors';
import { POINTER, TICK } from './glyphs';
import { RowSegment } from './RowSegment';
import { DETAIL_SEPARATOR } from '@texra-ai/worldline/schemas';
import { clampListIndex, nextListIndex } from '@ui/wa/listInteraction';

export interface SelectItem<T> {
  readonly value: T;
  readonly label: string;
  readonly description?: string;
  readonly disabled?: boolean;
}

/** A group's heading among a list's rows: what `renderItem` returns for
 *  the disabled item that names the group. One row, clipped to the list. */
export function SelectGroupHeading(props: {
  readonly text: string;
}): React.JSX.Element {
  return (
    <Box height={1} overflowY="hidden">
      <Text bold dimColor wrap="truncate-end">
        {props.text}
      </Text>
    </Box>
  );
}

interface SelectProps<T> {
  readonly items: readonly SelectItem<T>[];
  /** Value currently active in the system (rendered with a tick). */
  readonly activeValue?: T;
  readonly onSelect: (value: T) => void;
  readonly onCancel: () => void;
  readonly maxVisibleItems: number;
  readonly showOverflow?: boolean;
  /** Controlled highlighted value. `null` keeps the internal keyboard cursor
   *  ready without presenting a row as selected. */
  readonly highlightedValue?: T | null;
  readonly onHighlightChange?: (value: T) => void;
  /** A standalone focus target rather than a menu: no 1-9/a-z activation,
   *  and a move past either edge stops instead of wrapping. */
  readonly arrowsOnly?: boolean;
  /** Absent, a single-select list: hotkeys (1-9, then a-z) select-and-close
   *  via `onSelect`; Enter does the same on the highlighted row; Space is
   *  unhandled. Present, a multi-select one: Space and hotkeys instead toggle
   *  membership via `onToggle` (caller owns the selected set and reads it
   *  back in its own `onSelect`, which Enter still calls once to submit); the
   *  tick glyph reflects `selected` instead of `activeValue`. */
  readonly multi?: {
    readonly selected: ReadonlySet<T>;
    readonly onToggle: (value: T) => void;
  };
  /** Paints the row after Select's own focus-pointer gutter cell. */
  readonly renderItem?: (
    item: SelectItem<T>,
    state: {
      readonly active: boolean;
      /** On the focused row, what the list hides (`+1 earlier, +2 more`). */
      readonly overflowText: string | undefined;
    },
  ) => ReactNode;
}

/** The row a move lands on: the next enabled one, else, past the last, the
 *  other edge. A menu that mixes disabled rows with enabled ones stops at its
 *  last choice instead. */
function nextSelectHighlightIndex<T>(
  items: readonly SelectItem<T>[],
  highlight: number,
  direction: -1 | 1,
  wrap: boolean,
): number {
  const count = items.length;
  if (count === 0) return 0;
  const current = clampListIndex(highlight, count);
  for (let i = current + direction; i >= 0 && i < count; i += direction) {
    if (!Arr.getUnsafe(items, i).disabled) return i;
  }
  const disabled = Boolean(items[current]?.disabled);
  if (items.some((item) => Boolean(item.disabled) !== disabled)) return current;
  return wrap
    ? nextListIndex(direction === 1 ? 'next' : 'previous', current, count)
    : clampListIndex(current + direction, count);
}

/** The single-key shortcut of each row, in order; later rows have none. */
const HOTKEYS = '123456789abcdefghijklmnopqrstuvwxyz';

/**
 * The shortcut keys a list of `itemCount` rows answers, as a key hint names
 * them: `1`, `1-4`, or `1-9/a-z` once the letters start. Undefined for an
 * empty list.
 */
export function selectHotkeyRangeLabel(itemCount: number): string | undefined {
  if (itemCount <= 0) return undefined;
  if (itemCount === 1) return '1';
  if (itemCount <= 9) return `1-${itemCount}`;
  return '1-9/a-z';
}

export function Select<T>(props: SelectProps<T>): React.JSX.Element {
  const { items } = props;
  const itemCount = items.length;
  const [highlight, setHighlight] = useState(() => {
    const active = items.findIndex(({ value }) => value === props.activeValue);
    return items[active] && !items[active].disabled
      ? active
      : Math.max(
          0,
          items.findIndex((item) => !item.disabled),
        );
  });
  const highlightRef = useRef(highlight);
  const { columns } = useWindowSize();
  // A label takes 40% of the row, never under 24 columns; the rest is its
  // description.
  const labelMaxCols = Math.max(24, Math.floor((columns || 0) * 0.4));
  // Drop input after cancel until React commits the resulting transition. A
  // parent may reuse this Select instance for the destination screen, so the
  // guard must not remain latched across renders.
  const cancelledRef = useRef(false);

  function cancelAndDrop(): void {
    cancelledRef.current = true;
    props.onCancel();
  }

  useEffect(() => {
    const index = items.findIndex(
      ({ value }) => value === props.highlightedValue,
    );
    const next =
      index >= 0 ? index : clampListIndex(highlightRef.current, itemCount);
    highlightRef.current = next;
    setHighlight(next);
    // Item identity is intentional: a same-length reorder must relocate a
    // controlled highlighted value. Callers stabilize unchanged item arrays.
  }, [props.highlightedValue, items, itemCount]);

  useEffect(() => {
    cancelledRef.current = false;
  });

  // The window of rows drawn, centered on the highlight where it can be.
  const visibleItemCount = Num.clamp(props.maxVisibleItems, {
    minimum: 0,
    maximum: itemCount,
  });
  const hiddenBefore = Num.clamp(highlight - Math.floor(visibleItemCount / 2), {
    minimum: 0,
    maximum: itemCount - visibleItemCount,
  });
  const hiddenAfter = itemCount - visibleItemCount - hiddenBefore;
  const inlineOverflowText = selectVisibleInlineOverflowText({
    hiddenAfter,
    hiddenBefore,
    showOverflow: props.showOverflow,
    visibleItemCount,
  });

  const typingAhead = useContext(TypingAhead);
  const moveHighlight = (direction: -1 | 1): void => {
    const current = highlightRef.current;
    const next = nextSelectHighlightIndex(
      items,
      current,
      direction,
      !props.arrowsOnly,
    );
    if (props.arrowsOnly && next === current) {
      return;
    }
    highlightRef.current = next;
    setHighlight(next);
    const item = items[next];
    if (item) props.onHighlightChange?.(item.value);
  };

  useInput(
    (input, key) => {
      if (cancelledRef.current) return;
      if (key.upArrow) {
        moveHighlight(-1);
        return;
      }
      if (key.downArrow) {
        moveHighlight(1);
        return;
      }
      // A fast Esc followed by another key can arrive as an Alt/meta chord.
      // Select forms have no meta shortcuts, so treat that as cancel-and-drop.
      if (key.escape || key.meta) {
        cancelAndDrop();
        return;
      }
      if (props.multi !== undefined && input === ' ') {
        const choice = items[highlightRef.current];
        if (choice && !choice.disabled) props.multi.onToggle(choice.value);
        return;
      }
      if (isPlainReturnInput(input, key)) {
        const choice = items[highlightRef.current];
        if (choice && !choice.disabled) props.onSelect(choice.value);
        return;
      }
      if (!key.ctrl && input.length > 2) {
        cancelAndDrop();
        return;
      }
      // Ctrl chords are never row shortcuts. A burst of two keys acts on its
      // first; anything longer is pasted text.
      if (key.ctrl || props.arrowsOnly) return;
      if (input === '' || input.length > 2) return;
      const index = HOTKEYS.indexOf(input.charAt(0).toLowerCase());
      const choice = items[index];
      if (!choice || choice.disabled) return;
      highlightRef.current = index;
      props.onHighlightChange?.(choice.value);
      if (props.multi !== undefined) {
        // The list goes on rendering after a toggle, so the pointer follows.
        setHighlight(index);
        props.multi.onToggle(choice.value);
      } else {
        props.onSelect(choice.value);
      }
    },
    { isActive: !typingAhead },
  );

  return (
    <Box flexDirection="column" aria-role="listbox">
      {props.showOverflow && hiddenBefore > 0 ? (
        <Text dimColor wrap="truncate-end">
          {previousRowsText(hiddenBefore)}
        </Text>
      ) : null}
      {Array.from({ length: visibleItemCount }, (_, offset) => {
        const i = hiddenBefore + offset;
        const item = Arr.getUnsafe(items, i);
        const focused = props.highlightedValue !== null && i === highlight;
        const active =
          props.multi !== undefined
            ? props.multi.selected.has(item.value)
            : item.value === props.activeValue;
        const pointer = focused ? POINTER : ' ';
        const tick = active ? TICK : ' ';
        const shortcut = i < HOTKEYS.length ? `${HOTKEYS[i]}.` : '  ';
        const showInlineOverflow = focused && inlineOverflowText;
        const focusColor = focused ? COLOR_HINT : undefined;
        return (
          <Box
            key={`${i}:${item.label}`}
            minWidth={0}
            aria-role="option"
            aria-state={{
              selected: focused,
              checked: active,
              disabled: item.disabled,
            }}
          >
            {props.renderItem ? (
              <>
                <Box flexShrink={0}>
                  <Text aria-hidden color={focusColor}>
                    {pointer}
                  </Text>
                </Box>
                {props.renderItem(item, {
                  active,
                  overflowText: showInlineOverflow || undefined,
                })}
              </>
            ) : (
              <>
                {/* Pointer/tick glyphs are decorative for screen readers — the
                    option role + state above already announce focus/active. The
                    hotkey stays audible because it is actionable. */}
                <Box flexShrink={0}>
                  <Text aria-hidden color={focusColor}>
                    {pointer} {tick}{' '}
                  </Text>
                  <Text color={focusColor}>{shortcut} </Text>
                </Box>
                <Box flexShrink={0} maxWidth={labelMaxCols}>
                  <Text
                    color={focusColor}
                    dimColor={item.disabled}
                    wrap="truncate-end"
                  >
                    {item.label}
                  </Text>
                </Box>
                {showInlineOverflow ? (
                  <Box flexShrink={0}>
                    <Text
                      dimColor
                    >{`${DETAIL_SEPARATOR}${inlineOverflowText}`}</Text>
                  </Box>
                ) : null}
                {item.description && !showInlineOverflow ? (
                  <RowSegment
                    dimColor
                    flexShrink={1}
                  >{`${DETAIL_SEPARATOR}${item.description}`}</RowSegment>
                ) : null}
              </>
            )}
          </Box>
        );
      })}
      {props.showOverflow && hiddenAfter > 0 ? (
        <Text dimColor wrap="truncate-end">
          {moreRowsText(hiddenAfter)}
        </Text>
      ) : null}
    </Box>
  );
}
