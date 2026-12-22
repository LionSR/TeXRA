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
import { Number as Num } from 'effect';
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

/** Either a menu with its enabled and disabled items, or a list of
 *  selectable values whose labels are needed only on screen. */
export type SelectItems<T> =
  | readonly SelectItem<T>[]
  | {
      readonly values: readonly T[];
      readonly display: (
        value: T,
      ) => Pick<SelectItem<T>, 'label' | 'description'>;
    };

/** The total, including any disabled headings in the list. */
export function selectItemCount<T>(items: SelectItems<T>): number {
  return 'display' in items ? items.values.length : items.length;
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
  readonly items: SelectItems<T>;
  /** Value currently active in the system (rendered with a tick). */
  readonly activeValue?: T;
  readonly onSelect: (value: T) => void;
  readonly onCancel: () => void;
  readonly maxVisibleItems?: number;
  readonly showOverflow?: boolean;
  /** Whether this list currently owns terminal input. */
  readonly isActive?: boolean;
  /** Controlled highlighted value. `null` keeps the internal keyboard cursor
   *  ready without presenting a row as selected. */
  readonly highlightedValue?: T | null;
  readonly onHighlightChange?: (value: T) => void;
  /** Disable direct 1-9/a-z activation for arrow-only lists. */
  readonly hotkeys?: boolean;
  /** Set false when this Select is a standalone focus target rather than a
   *  cyclic menu: a move past either edge clamps instead of wrapping.
   *  Defaults to true (existing wrap-around behavior). */
  readonly wrap?: boolean;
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
      readonly focused: boolean;
      /** On the focused row, what the list hides (`+1 earlier, +2 more`). */
      readonly overflowText: string | undefined;
    },
  ) => ReactNode;
}

function selectValueIndex<T>(
  items: SelectItems<T>,
  value: T | null | undefined,
): number {
  if ('display' in items)
    return value == null ? -1 : items.values.indexOf(value);
  return items.findIndex((item) => item.value === value);
}

function selectInitialHighlightIndex<T>(
  items: SelectItems<T>,
  active: T | undefined,
): number {
  const index = selectValueIndex(items, active);
  if ('display' in items) return Math.max(0, index);
  if (index >= 0 && !items[index].disabled) return index;
  return Math.max(
    0,
    items.findIndex((item) => !item.disabled),
  );
}

function nextSelectHighlightIndex<T>({
  direction,
  highlight,
  items,
  wrap = true,
}: {
  readonly direction: -1 | 1;
  readonly highlight: number;
  readonly items: SelectItems<T>;
  readonly wrap?: boolean;
}): number {
  const count = selectItemCount(items);
  if (count === 0) return 0;
  const current = clampListIndex(highlight, count);
  if (!('display' in items)) {
    // Stop at the next enabled neighbor. A menu with disabled headings
    // and enabled choices stops at the last choice in either direction.
    for (let i = current + direction; i >= 0 && i < count; i += direction) {
      if (!items[i].disabled) return i;
    }
    const disabled = items[current].disabled ?? false;
    if (items.some((item) => (item.disabled ?? false) !== disabled))
      return current;
  }
  return wrap
    ? nextListIndex(direction === 1 ? 'next' : 'previous', current, count)
    : clampListIndex(current + direction, count);
}

function visibleSelectRange({
  itemCount,
  highlight,
  maxVisibleItems,
}: {
  readonly itemCount: number;
  readonly highlight: number;
  readonly maxVisibleItems: number | undefined;
}): { readonly start: number; readonly end: number } {
  if (itemCount <= 0) return { start: 0, end: 0 };
  const visibleCount =
    maxVisibleItems == null
      ? itemCount
      : Num.clamp(itemCount, {
          minimum: 0,
          maximum: Math.max(0, maxVisibleItems),
        });
  if (visibleCount <= 0) return { start: 0, end: 0 };
  const clampedHighlight = clampListIndex(highlight, itemCount);
  const centerOffset = Math.floor(visibleCount / 2);
  const start = Num.clamp(clampedHighlight - centerOffset, {
    minimum: 0,
    maximum: itemCount - visibleCount,
  });
  return { start, end: start + visibleCount };
}

function selectItemRenderKey<T>(item: SelectItem<T>, index: number): string {
  return `${index}:${item.label}`;
}

/**
 * Single-key shortcut for a row: `1`-`9` for the first nine, then `a`-`z` for
 * rows 10-35. Rows beyond that have no shortcut (undefined).
 */
function selectHotkeyForIndex(index: number): string | undefined {
  if (index < 0) return undefined;
  if (index < 9) return String(index + 1);
  const letterIndex = index - 9;
  if (letterIndex < 26) return String.fromCharCode(97 + letterIndex);
  return undefined;
}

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

/** Inverse of {@link selectHotkeyForIndex}: maps a typed key to a row index. */
function selectIndexForHotkey(input: string): number | undefined {
  if (input.length !== 1) return undefined;
  if (input >= '1' && input <= '9') {
    return input.charCodeAt(0) - '1'.charCodeAt(0);
  }
  const lower = input.toLowerCase();
  if (lower >= 'a' && lower <= 'z') {
    return 9 + (lower.charCodeAt(0) - 'a'.charCodeAt(0));
  }
  return undefined;
}

/**
 * Ink can deliver rapid key presses as one input chunk. Menus should still
 * honor the first shortcut from a tiny burst instead of silently dropping it.
 * Longer chunks are likely pasted text or a slash command racing a closing
 * form, so treating their first letter as a row shortcut is surprising.
 */
function selectIndexForHotkeyInput(input: string): number | undefined {
  if (input.length > 2) return undefined;
  const first = input.at(0);
  return first == null ? undefined : selectIndexForHotkey(first);
}

export function Select<T>(props: SelectProps<T>): React.JSX.Element {
  const { items } = props;
  const itemCount = selectItemCount(items);
  const [highlight, setHighlight] = useState(() =>
    selectInitialHighlightIndex(items, props.activeValue),
  );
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
    const index = selectValueIndex(items, props.highlightedValue);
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

  const visibleRange = visibleSelectRange({
    itemCount,
    highlight,
    maxVisibleItems: props.maxVisibleItems,
  });
  const hiddenBefore = visibleRange.start;
  const hiddenAfter = itemCount - visibleRange.end;
  // Key presses can name a row outside the window. Only rendering needs
  // a formatted label, even when a shortcut jumps straight to another row.
  const choiceAt = (
    index: number,
  ): Pick<SelectItem<T>, 'value' | 'disabled'> | undefined => {
    if (index >= itemCount) return;
    return 'display' in items ? { value: items.values[index] } : items[index];
  };
  const visibleItemCount = visibleRange.end - visibleRange.start;
  const inlineOverflowText = selectVisibleInlineOverflowText({
    hiddenAfter,
    hiddenBefore,
    showOverflow: props.showOverflow,
    visibleItemCount,
  });

  const typingAhead = useContext(TypingAhead);
  const moveHighlight = (direction: -1 | 1): void => {
    const current = highlightRef.current;
    const next = nextSelectHighlightIndex({
      direction,
      highlight: current,
      items,
      wrap: props.wrap,
    });
    if (props.wrap === false && next === current) {
      return;
    }
    highlightRef.current = next;
    setHighlight(next);
    const item = choiceAt(next);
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
        const choice = choiceAt(highlightRef.current);
        if (choice && !choice.disabled) props.multi.onToggle(choice.value);
        return;
      }
      if (isPlainReturnInput(input, key)) {
        const choice = choiceAt(highlightRef.current);
        if (choice && !choice.disabled) props.onSelect(choice.value);
        return;
      }
      if (!key.ctrl && input.length > 2) {
        cancelAndDrop();
        return;
      }
      // Single-key jumps (1-9, then a-z) for direct selection (or, in multi
      // mode, direct toggle). Ignore Ctrl chords: Ctrl+C exits the app through
      // App's unified handler, and other Ctrl+<letter> chords were never
      // meant as row hotkeys.
      if (!key.ctrl && props.hotkeys !== false) {
        const idx = selectIndexForHotkeyInput(input);
        if (idx != null) {
          const choice = choiceAt(idx);
          if (choice && !choice.disabled) {
            highlightRef.current = idx;
            props.onHighlightChange?.(choice.value);
            if (props.multi !== undefined) {
              // Unlike single-select's onSelect, onToggle doesn't end this
              // list's lifetime — it keeps rendering, so the visible pointer
              // and scroll window must actually follow the hotkey press.
              setHighlight(idx);
              props.multi.onToggle(choice.value);
            } else {
              props.onSelect(choice.value);
            }
          }
        }
      }
    },
    { isActive: (props.isActive ?? true) && !typingAhead },
  );

  return (
    <Box flexDirection="column" aria-role="listbox">
      {props.showOverflow && hiddenBefore > 0 ? (
        <Text dimColor wrap="truncate-end">
          {previousRowsText(hiddenBefore)}
        </Text>
      ) : null}
      {Array.from({ length: visibleItemCount }, (_, offset) => {
        const i = visibleRange.start + offset;
        let item: SelectItem<T>;
        if ('display' in items) {
          const value = items.values[i];
          item = { value, ...items.display(value) };
        } else item = items[i];
        const focused = props.highlightedValue !== null && i === highlight;
        const active =
          props.multi !== undefined
            ? props.multi.selected.has(item.value)
            : item.value === props.activeValue;
        const pointer = focused ? POINTER : ' ';
        const tick = active ? TICK : ' ';
        const hotkey = selectHotkeyForIndex(i);
        const shortcut = hotkey ? `${hotkey}.` : '  ';
        const showInlineOverflow = focused && inlineOverflowText;
        const focusColor = focused ? COLOR_HINT : undefined;
        return (
          <Box
            key={selectItemRenderKey(item, i)}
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
                  focused,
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
