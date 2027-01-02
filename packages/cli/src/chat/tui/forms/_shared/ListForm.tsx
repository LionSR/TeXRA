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
import { LoadingIndicator } from '@cli/tui/ui/LoadingIndicator';
import {
  Select,
  selectHotkeyRangeLabel,
  type SelectItem,
} from '@cli/tui/ui/Select';
import type { ProcessServices } from '@texra-ai/worldline/host';
import { joinFacts } from '@texra-ai/worldline/schemas';
import type { Effect } from 'effect';

import { useChatProcess } from '../../chatProcess';
import { FormFrame, formFrameChromeRows } from './FormFrame';
import {
  runFormWrite,
  useAsyncResource,
  useHeldListInput,
} from './useAsyncListForm';

/** At or below this many rows a form drops to its compact layout: no
 *  description, and the list in the rows the frame, the compact detail and
 *  the key row leave. */
const COMPACT_FORM_MAX_ROWS = 9;

/** What a form that stays open over its writes takes. */
export interface WritingFormProps {
  readonly availableRows: number;
  readonly onClose: () => void;
  /** Told why a write could not be saved. */
  readonly onError: (error: unknown) => void;
}

interface ListFormProps<T> {
  readonly title: string;
  readonly compactTitle?: string;
  readonly availableRows: number;
  readonly items: readonly SelectItem<T>[];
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
  const itemCount = props.items.length;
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
  const compact = props.availableRows <= COMPACT_FORM_MAX_ROWS;
  const title = (compact ? props.compactTitle : undefined) ?? props.title;
  const description = compact ? undefined : props.description;
  const selectMarginTop = compact ? 0 : (props.selectMarginTop ?? 0);
  const hints = [
    NAVIGATE_HINT,
    {
      key: hotkeys === undefined ? 'Enter' : `${hotkeys}/Enter`,
      action: props.action,
    },
    ...((compact ? undefined : props.extraHints) ?? []),
    props.escape ?? CLOSE_HINT,
  ];
  // Compact, the frame paints no footer: the key row is the last body row.
  const frameHints = compact ? [] : hints;
  const contentWidth = borderedPanelContentWidth(columns);
  const selectRows = Math.max(
    1,
    props.availableRows -
      formFrameChromeRows(title, frameHints, contentWidth) -
      (compact ? 1 : 0) -
      (description ? wrappedRowCount(description, contentWidth) : 0) -
      detailRows -
      footerRows -
      selectMarginTop,
  );
  // On a very short terminal the choices take the rows the overflow markers
  // would.
  const showOverflow = !compact && itemCount > selectRows && selectRows >= 3;
  return (
    <FormFrame title={title} hints={frameHints}>
      {description ? <Text dimColor>{description}</Text> : null}
      <Box ref={detailRef} flexDirection="column" flexShrink={0}>
        {compact ? props.compactDetail : props.detail}
      </Box>
      <Box flexDirection="column" marginTop={selectMarginTop}>
        <Select
          items={props.items}
          activeValue={props.activeValue}
          highlightedValue={props.highlightedValue}
          onHighlightChange={props.onHighlightChange}
          maxVisibleItems={showOverflow ? selectRows - 2 : selectRows}
          showOverflow={showOverflow}
          onSelect={props.onSelect}
          onCancel={props.onCancel}
        />
      </Box>
      {compact ? (
        <KeyHints hints={hints} />
      ) : (
        <Box ref={footerRef} flexDirection="column" flexShrink={0}>
          {props.footer}
        </Box>
      )}
    </FormFrame>
  );
}

/** Runs a write, then reloads the list, keeping the current data on screen
 *  until it returns; a failed write goes to `onError`. */
type UpdateList = (
  write: Effect.Effect<void, Error, ProcessServices>,
  onError: (error: unknown) => void,
) => void;

/** What `list` may decide from the loaded data: every list prop except those
 *  the loading and error frames read before any data exists. */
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
    controls: { readonly data: TData; readonly update: UpdateList },
  ) => void;
}

/**
 * A list that loads: it holds the keys typed before the list listens, and Esc
 * closes it while it loads or once loading failed.
 */
export function AsyncListForm<TData, TValue>(
  props: AsyncListFormProps<TData, TValue>,
): React.JSX.Element {
  const { loadingLabel, load, list, question, onSelect, ...listProps } = props;
  const { title, onCancel } = listProps;
  const { chat } = useChatProcess();
  const { data, error, reload } = useAsyncResource({ load });
  useHeldListInput({
    listShown: data !== undefined && error === undefined,
    failed: error !== undefined,
    onClose: onCancel,
  });
  if (error !== undefined) {
    return (
      <FormFrame tone="danger" title={joinFacts([title, 'error'])}>
        <Text>{error}</Text>
      </FormFrame>
    );
  }
  if (data === undefined) {
    return (
      <FormFrame title={title}>
        <LoadingIndicator label={loadingLabel} />
      </FormFrame>
    );
  }
  if (question) return <>{question}</>;

  const update: UpdateList = (write, onError) =>
    runFormWrite(chat, () => write, { onSuccess: reload, onError });
  return (
    <ListForm
      {...listProps}
      {...list(data)}
      onSelect={(value) => onSelect(value, { data, update })}
    />
  );
}
