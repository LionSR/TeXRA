import {
  Box,
  Text,
  useBoxMetrics,
  useInput,
  useWindowSize,
  type DOMElement,
} from 'ink';
import { useRef, type ReactNode } from 'react';

import { wrappedRowCount } from '@cli/tui/ansiWrap';
import { isPlainReturnInput } from '@cli/tui/inputKeys';
import { borderedPanelContentWidth } from '@cli/tui/ui/BorderedPanel';
import {
  CLOSE_HINT,
  CLOSE_HINTS,
  ENTER_OR_ESC_CLOSE_HINTS,
  KeyHints,
  type KeyHint,
  NAVIGATE_HINT,
} from '@cli/tui/ui/KeyHints';
import {
  Select,
  selectHotkeyRangeLabel,
  type SelectItems,
  selectItemCount,
} from '@cli/tui/ui/Select';

import {
  FormFrame,
  formFrameChromeRows,
  renderAsyncListFormTransient,
} from './FormFrame';
import { useAsyncListForm } from './useAsyncListForm';
import type { ProcessServices } from '@texra-ai/worldline/host';
import { type Effect, Number as Num } from 'effect';

/** At or below this many rows a form drops to its compact layout: no
 *  description, and the list in the rows the frame, the compact detail and
 *  the key row leave. */
const COMPACT_FORM_MAX_ROWS = 9;

/**
 * How many list rows the form's `Select` may show and whether to spend rows
 * on overflow markers. The frame (`frameRows`), the wrapped description
 * (`descriptionRows`) and the measured detail rows come off the budget first; on a very
 * short terminal (fewer than 3 list rows) the active choice stays visible
 * instead of the whole budget going to overflow markers.
 */
function listFormSelectWindow(args: {
  readonly availableRows: number;
  readonly itemCount: number;
  readonly frameRows: number;
  readonly descriptionRows: number;
  readonly detailRows: number;
  readonly footerRows: number;
  readonly selectMarginTop?: number;
}): {
  readonly maxVisibleItems: number;
  readonly showOverflow: boolean;
} {
  const chromeRows =
    args.frameRows +
    args.descriptionRows +
    args.detailRows +
    args.footerRows +
    Math.max(0, args.selectMarginTop ?? 0);
  const selectRows = Math.max(1, args.availableRows - chromeRows);
  if (args.itemCount <= selectRows) {
    return { maxVisibleItems: args.itemCount, showOverflow: false };
  }
  if (selectRows < 3) {
    return { maxVisibleItems: selectRows, showOverflow: false };
  }
  return { maxVisibleItems: selectRows - 2, showOverflow: true };
}

interface ListFormProps<T> {
  readonly title: string;
  readonly compactTitle?: string;
  readonly availableRows: number;
  readonly items: SelectItems<T>;
  readonly activeValue?: T;
  readonly highlightedValue?: T;
  readonly onHighlightChange?: (value: T) => void;
  /** One dim line of guidance under the title. The form paints it and
   *  counts the rows it wraps to, so a long line never pushes the list out
   *  of the frame. */
  readonly description?: string;
  /** Anything else between the description and the list. The form
   *  measures the rows it takes, wrapped lines and margins included. */
  readonly detail?: ReactNode;
  /** Anything rendered below the list and above the key hints. Measured into
   *  the select row budget alongside `detail`. */
  readonly footer?: ReactNode;
  /** What the compact layout shows above the list, measured like `detail`. */
  readonly compactDetail?: ReactNode;
  readonly emptyMessage?: string;
  /** The empty picker also closes on Enter; its footer says so. */
  readonly emptyClosesOnEnter?: boolean;
  readonly selectMarginTop?: number;
  readonly action: string;
  /** Form-specific keys shown between the select and `Esc` hints. */
  readonly extraHints?: readonly KeyHint[];
  /** What Esc does, `Esc close` by default. */
  readonly escape?: KeyHint;
  readonly onSelect: (value: T) => void;
  readonly onCancel: () => void;
}

/** Common list-picker layout, geometry, compact mode, and key vocabulary. */
export function ListForm<T>(props: ListFormProps<T>): React.JSX.Element {
  const { columns } = useWindowSize();
  const detailRef = useRef<DOMElement>(null);
  const footerRef = useRef<DOMElement>(null);
  // Zero until the first layout, and in the layouts that draw no detail/footer box.
  const detailRows = useBoxMetrics(detailRef).height;
  const footerRows = useBoxMetrics(footerRef).height;
  const itemCount = selectItemCount(props.items);
  const empty = itemCount === 0 && props.emptyMessage !== undefined;
  useInput(
    (input, key) => {
      if (
        key.escape ||
        (props.emptyClosesOnEnter && isPlainReturnInput(input, key))
      )
        props.onCancel();
    },
    { isActive: empty },
  );
  if (empty) {
    return (
      <FormFrame
        tone="warning"
        title={props.title}
        hints={
          props.emptyClosesOnEnter ? ENTER_OR_ESC_CLOSE_HINTS : CLOSE_HINTS
        }
      >
        <Text>{props.emptyMessage}</Text>
        {props.detail}
      </FormFrame>
    );
  }

  const hotkeys = selectHotkeyRangeLabel(itemCount);
  const primary = {
    key: hotkeys === undefined ? 'Enter' : `${hotkeys}/Enter`,
    action: props.action,
  };
  const escape = props.escape ?? CLOSE_HINT;

  const contentWidth = borderedPanelContentWidth(columns);
  if (props.availableRows <= COMPACT_FORM_MAX_ROWS) {
    const title = props.compactTitle ?? props.title;
    // The frame paints no footer of its own here; the key row is the last
    // body row.
    const keyRows = 1;
    return (
      <FormFrame title={title} hints={[]}>
        <Box ref={detailRef} flexDirection="column" flexShrink={0}>
          {props.compactDetail}
        </Box>
        <Select
          items={props.items}
          activeValue={props.activeValue}
          highlightedValue={props.highlightedValue}
          onHighlightChange={props.onHighlightChange}
          maxVisibleItems={Num.clamp(
            props.availableRows -
              formFrameChromeRows(title, [], contentWidth) -
              detailRows -
              keyRows,
            { minimum: 1, maximum: itemCount },
          )}
          showOverflow={false}
          onSelect={props.onSelect}
          onCancel={props.onCancel}
        />
        <KeyHints hints={[NAVIGATE_HINT, primary, escape]} />
      </FormFrame>
    );
  }

  const hints = [NAVIGATE_HINT, primary, ...(props.extraHints ?? []), escape];
  const selectWindow = listFormSelectWindow({
    availableRows: props.availableRows,
    itemCount,
    frameRows: formFrameChromeRows(props.title, hints, contentWidth),
    descriptionRows: props.description
      ? wrappedRowCount(props.description, contentWidth)
      : 0,
    detailRows,
    footerRows,
    selectMarginTop: props.selectMarginTop,
  });
  return (
    <FormFrame title={props.title} hints={hints}>
      {props.description ? <Text dimColor>{props.description}</Text> : null}
      <Box ref={detailRef} flexDirection="column" flexShrink={0}>
        {props.detail}
      </Box>
      <Box
        flexDirection="column"
        marginTop={Math.max(0, props.selectMarginTop ?? 0)}
      >
        <Select
          items={props.items}
          activeValue={props.activeValue}
          highlightedValue={props.highlightedValue}
          onHighlightChange={props.onHighlightChange}
          maxVisibleItems={selectWindow.maxVisibleItems}
          showOverflow={selectWindow.showOverflow}
          onSelect={props.onSelect}
          onCancel={props.onCancel}
        />
      </Box>
      <Box ref={footerRef} flexDirection="column" flexShrink={0}>
        {props.footer}
      </Box>
    </FormFrame>
  );
}

interface AsyncListFormControls<TData> {
  readonly data: TData;
  /** Run a write, then reload the list, keeping the current data on screen
   *  until it returns; a failed write becomes a transient notice. */
  readonly update: (write: Effect.Effect<void, Error, ProcessServices>) => void;
}

/** What `list` may decide from the loaded data: every list prop except the
 *  three the loading and error frames read before any data exists. */
type LoadedListProps<TValue> = Omit<
  ListFormProps<TValue>,
  'onSelect' | 'title' | 'onCancel' | 'emptyClosesOnEnter'
>;

interface AsyncListFormProps<TData, TValue> extends Omit<
  ListFormProps<TValue>,
  'items' | 'onSelect'
> {
  readonly loadingLabel: string;
  readonly load: () => Effect.Effect<TData, Error, ProcessServices>;
  /** The list for what loaded: its rows, and any other list prop that
   *  depends on the data, which replaces the static one. */
  readonly list: (
    data: TData,
  ) => Pick<LoadedListProps<TValue>, 'items'> &
    Partial<LoadedListProps<TValue>>;
  /** A question the form asks about a row, drawn in the list's place while
   *  it waits for the answer; the list keeps its data and its writes. */
  readonly question?: ReactNode;
  readonly onSelect: (
    value: TValue,
    controls: AsyncListFormControls<TData>,
  ) => void;
}

/**
 * The async lifecycle every `/`-form picker runs, over the shared picker
 * layout: load once, hold keystrokes typed before the list listens, render
 * the loading/error frame, and turn a selection into the caller's handler.
 */
export function AsyncListForm<TData, TValue>(
  props: AsyncListFormProps<TData, TValue>,
): React.JSX.Element {
  const { loadingLabel, load, list, question, onSelect, ...listProps } = props;
  const { data, loading, error, update } = useAsyncListForm<TData>({
    load,
    onClose: listProps.onCancel,
  });
  const transient = renderAsyncListFormTransient({
    loading,
    error,
    title: listProps.title,
    loadingLabel,
  });
  if (transient) return transient;
  if (data === undefined) {
    throw new Error(`${listProps.title} list finished loading without data.`);
  }
  if (question) return <>{question}</>;

  return (
    <ListForm
      {...listProps}
      {...list(data)}
      onSelect={(value) => onSelect(value, { data, update })}
    />
  );
}
