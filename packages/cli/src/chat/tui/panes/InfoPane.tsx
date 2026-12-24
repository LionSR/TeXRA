// Third-party imports
import { useLayoutEffect } from 'react';
import { useInput, useWindowSize } from 'ink';

// Local imports - TUI layout, input, and markdown rendering
import { borderedPanelContentWidth } from '@cli/tui/ui/BorderedPanel';
import { CLOSE_HINTS } from '@cli/tui/ui/KeyHints';
import { LinkedText } from '@cli/tui/ui/LinkedText';
import { FormFrame, formFrameChromeRows } from '../forms/_shared/FormFrame';
import { renderAnsiMarkdown } from '../render/ansiMarkdown';

interface InfoPaneProps {
  readonly title: string;
  readonly lines: readonly string[];
  readonly availableRows: number;
  readonly onClose: () => void;
  readonly onOverflow: (lines: readonly string[]) => void;
}

/** Stateless, Esc-only reference text surface with a strict row budget. */
export function InfoPane(props: InfoPaneProps): React.JSX.Element | null {
  const { columns } = useWindowSize();
  const textWidth = borderedPanelContentWidth(columns);
  const { lines } = renderAnsiMarkdown(props.lines.join('\n'), textWidth);
  const fits =
    formFrameChromeRows(props.title, CLOSE_HINTS, textWidth) + lines.length <=
    props.availableRows;

  useInput((_input, key) => {
    if (fits && key.escape) props.onClose();
  });

  useLayoutEffect(() => {
    // Archive before paint rather than committing an empty foreground frame.
    // The parent clears this pane in the same update.
    if (!fits) props.onOverflow(props.lines);
  }, [fits, props.lines, props.onOverflow]);

  if (!fits) return null;
  return (
    <FormFrame title={props.title}>
      <LinkedText>{lines.join('\n')}</LinkedText>
    </FormFrame>
  );
}
