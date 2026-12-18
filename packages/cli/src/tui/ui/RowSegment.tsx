import { Box, Text } from 'ink';

/** One cell of a single-line row: it shrinks by `flexShrink` against its
 *  neighbours and cuts its text at the end, so the row never wraps. */
export function RowSegment({
  bold,
  children,
  color,
  dimColor,
  flexShrink,
}: {
  readonly bold?: boolean;
  readonly children: React.ReactNode;
  readonly color?: string;
  readonly dimColor?: boolean;
  readonly flexShrink: number;
}): React.JSX.Element {
  return (
    <Box minWidth={0} flexShrink={flexShrink}>
      <Text bold={bold} color={color} dimColor={dimColor} wrap="truncate-end">
        {children}
      </Text>
    </Box>
  );
}
