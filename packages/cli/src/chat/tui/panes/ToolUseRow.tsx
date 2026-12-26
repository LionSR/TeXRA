// CLI-native tool-call row: paints the styled-line model from toolRenderers.
// The spans carry all styling; the only rich block is the patch preview,
// which renders through DiffView instead of its plain-text projection.

import { Fragment, memo } from 'react';
import { Box, Text } from 'ink';
import type { ToolRow } from '@cli/chat/tui/state/sessionView';

import { TOOL_OUTPUT_PREFIX } from '@cli/tui/ui/glyphs';
import { clipToWidth } from '@cli/runtime/terminal/terminalText';

import { TOOL_OUTPUT_INDENT } from '../render/transcriptRowLines';
import { DiffView } from '../render/DiffView';
import {
  PATCH_PREVIEW_INDENT,
  toolUseMarginBottomRows,
  toolUseStyledLines,
  type ToolDisplayLine,
} from './toolRenderers';

function PatchPreview({
  groups,
  maxRows,
  width,
}: {
  readonly groups: Extract<ToolDisplayLine, { kind: 'patch' }>['groups'];
  readonly maxRows: number | undefined;
  readonly width: number;
}): React.JSX.Element {
  // The diff sits under two nested `paddingLeft={2}` boxes; derive its width
  // from the real terminal so the full-row bands fill exactly the available
  // columns instead of padding to a fixed default and wrapping on narrow
  // terminals. `DiffView` floors this at its own minimum.
  const diffWidth = width - PATCH_PREVIEW_INDENT;
  const labelWidth = width - 2;
  return (
    <Box
      flexDirection="column"
      height={maxRows}
      overflowY={maxRows === undefined ? undefined : 'hidden'}
      paddingLeft={2}
    >
      {groups.map((group, index) => (
        <Box key={`${group.fileLabel}-${index}`} flexDirection="column">
          <Text dimColor>
            {clipToWidth(`${TOOL_OUTPUT_PREFIX}${group.fileLabel}`, labelWidth)}
          </Text>
          <Box flexDirection="column" paddingLeft={2}>
            <DiffView
              lines={group.lines}
              maxDisplayLines={
                maxRows === undefined ? 0 : Math.max(1, maxRows - 1)
              }
              width={diffWidth}
            />
          </Box>
        </Box>
      ))}
    </Box>
  );
}

type ToolDisplaySpan = Extract<
  ToolDisplayLine,
  { kind: 'row' }
>['spans'][number];

/** Translate semantic span styles to Ink's Text properties. */
function toolDisplaySpanTextProps(span: ToolDisplaySpan): {
  readonly bold: boolean | undefined;
  readonly color: string | undefined;
  readonly dimColor: boolean;
} {
  return {
    bold: span.bold,
    color: span.color,
    dimColor: span.dim === true && span.color === undefined,
  };
}

interface ToolDisplayViewportLine {
  readonly index: number;
  readonly line: ToolDisplayLine;
  readonly maxRows?: number;
}

function toolDisplayViewport(
  lines: readonly ToolDisplayLine[],
  maxRows: number | undefined,
): readonly ToolDisplayViewportLine[] {
  const indexed = lines.map((line, index) => ({ index, line }));
  if (maxRows === undefined) return indexed;

  let remainingRows = Math.max(1, Math.floor(maxRows));
  const visible: ToolDisplayViewportLine[] = [];
  for (const item of indexed.toReversed()) {
    const lineRows =
      item.line.kind === 'patch'
        ? item.line.groups.reduce((n, group) => n + 1 + group.lines.length, 0)
        : item.line.kind === 'block'
          ? item.line.lines.length
          : 1;
    visible.unshift({
      ...item,
      ...(lineRows > remainingRows ? { maxRows: remainingRows } : {}),
    });
    remainingRows -= Math.min(lineRows, remainingRows);
    if (remainingRows === 0) break;
  }
  return visible;
}

// Memoized: tool-use objects stay reference-identical across stream-sync
// ticks unless their status/result changed, so streaming text deltas skip
// re-rendering every finished tool row in the live region.
export const ToolUseRow = memo(function ToolUseRow({
  maxRows,
  toolRow,
  width,
}: {
  readonly maxRows: number | undefined;
  readonly toolRow: ToolRow;
  readonly width: number;
}): React.JSX.Element {
  const lines = toolUseStyledLines(toolRow, width);
  const viewport = toolDisplayViewport(lines, maxRows);
  return (
    <Box
      flexDirection="column"
      marginBottom={
        maxRows === undefined ? toolUseMarginBottomRows(toolRow, width) : 0
      }
    >
      {viewport.map(({ index, line, maxRows: lineMaxRows }) =>
        line.kind === 'patch' ? (
          <PatchPreview
            key={index}
            groups={line.groups}
            maxRows={lineMaxRows}
            width={width}
          />
        ) : line.kind === 'block' ? (
          <Box key={index} paddingLeft={2}>
            <Text wrap="truncate-end">
              {(lineMaxRows === undefined
                ? line.lines
                : line.lines.slice(-lineMaxRows)
              ).map((body, i) => (
                <Fragment key={i}>
                  {i ? '\n' : ''}
                  <Text dimColor>
                    {i === 0 && lineMaxRows === undefined
                      ? TOOL_OUTPUT_PREFIX
                      : TOOL_OUTPUT_INDENT}
                  </Text>
                  {line.color ? <Text color={line.color}>{body}</Text> : body}
                </Fragment>
              ))}
            </Text>
          </Box>
        ) : (
          <Box
            key={index}
            flexDirection="row"
            flexWrap="nowrap"
            paddingLeft={index === 0 ? 0 : 2}
          >
            {/* A display line is one measured row. Nested spans share its
                width; sibling Text boxes wrap and shrink independently. */}
            <Text wrap="truncate-end">
              {line.spans.map((span, spanIndex) => (
                <Text key={spanIndex} {...toolDisplaySpanTextProps(span)}>
                  {span.text}
                </Text>
              ))}
            </Text>
          </Box>
        ),
      )}
    </Box>
  );
});
