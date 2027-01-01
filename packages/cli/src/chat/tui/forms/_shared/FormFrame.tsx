// The rounded panel every `/` form paints: a bordered column, full terminal
// width, with a colored title and a key-hint footer (`Esc close` unless the
// form names its own keys).

import { useWindowSize } from 'ink';

import { CLOSE_HINTS, KeyHints, type KeyHint } from '@cli/tui/ui/KeyHints';
import {
  BorderedPanel,
  borderedPanelChromeRows,
} from '@cli/tui/ui/BorderedPanel';
import { wrappedRowCount } from '@cli/tui/ansiWrap';
import { COLOR_HINT } from '@cli/tui/ui/colors';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';

interface FormFrameProps {
  /** The status the frame shows, painted in its tone's colour: a failure
   *  or an empty list. Without one, the palette's informational hint. */
  readonly tone?: 'danger' | 'warning';
  readonly title: string;
  readonly children: React.ReactNode;
  /** The footer's keys, `Esc close` by default; an empty list paints no
   *  footer. */
  readonly hints?: readonly KeyHint[];
}

/** Rows a form frame paints besides its body at `contentWidth`: the border,
 *  the wrapped title and, behind its margin, the one-row footer (`KeyHints`
 *  truncates rather than wraps). */
export function formFrameChromeRows(
  title: string,
  hints: readonly KeyHint[],
  contentWidth: number,
): number {
  return (
    borderedPanelChromeRows(hints.length === 0 ? 0 : 1) +
    wrappedRowCount(title, contentWidth)
  );
}

export function FormFrame(props: FormFrameProps): React.JSX.Element {
  const { columns } = useWindowSize();
  const hints = props.hints ?? CLOSE_HINTS;
  return (
    <BorderedPanel
      color={props.tone ? TONE_PAINT[props.tone].color : COLOR_HINT}
      title={props.title}
      width={columns}
      footer={hints.length === 0 ? undefined : <KeyHints hints={hints} />}
    >
      {props.children}
    </BorderedPanel>
  );
}
