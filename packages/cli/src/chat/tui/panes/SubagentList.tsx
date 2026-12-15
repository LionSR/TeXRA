import { Box, Spacer, Text, useInput, useWindowSize } from 'ink';
import { useEffect, useMemo } from 'react';

import {
  Select,
  SelectGroupHeading,
  type SelectItem,
} from '@cli/tui/ui/Select';
import { COLOR_HINT } from '@cli/tui/ui/colors';
import { COLLAPSED, EXPANDED, TICK } from '@cli/tui/ui/glyphs';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import { useLiveNowMsSince } from '@cli/tui/useLiveNowMs';
import { truncateSummaryToWidth } from '@cli/runtime/terminal/terminalText';
import { nestedRollupLabel } from '@ui/copy/nestedRuns';
import { formatLoopPositionLabel, runStatus } from '@ui/copy/runStatus';

import { useSlashContext } from '../commands/slashRegistry';
import { killableRunId } from '../state/sessionView';
import {
  CHILD_ROW_METADATA_MIN_COLUMNS,
  CHILD_STATUS_MARKER,
  childRowMetadataText,
  pendingApprovalRowDisplay,
} from './SubagentListDisplay';
import {
  actOnSurface,
  childListHighlight,
  highlightChildListRun,
  type SessionListRow,
} from '../state/cliState';
import { pendingApprovalKindsByRun } from '../state/approvalQueue';
import { useSignal } from '../state/useSignal';
import {
  FACT_SEPARATOR,
  formatCompactDuration,
  formatResultCount,
  type RequestKind,
  type RunId,
  type RunView,
} from '@texra-ai/worldline/schemas';

const SUBAGENT_SUMMARY_MAX_COLUMNS = 100;

interface SegmentStyle {
  readonly bold?: boolean;
  readonly color?: string;
}

export function RowSegment({
  bold,
  children,
  color,
  dimColor,
  flexShrink,
}: SegmentStyle & {
  readonly children: React.ReactNode;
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

function ApprovalSegments({
  approval,
  bold,
  color,
}: SegmentStyle & {
  readonly approval: ReturnType<typeof pendingApprovalRowDisplay>;
}): React.JSX.Element | null {
  if (!approval) return null;
  return (
    <>
      <Box flexShrink={0}>
        <Text
          bold={bold}
          color={color}
        >{`${FACT_SEPARATOR}${approval.label}`}</Text>
      </Box>
      {approval.overflow ? (
        <RowSegment bold={bold} color={color} flexShrink={3}>
          {` ${approval.overflow}`}
        </RowSegment>
      ) : null}
    </>
  );
}

function SessionRow({
  active,
  focused,
  hiddenRowSummary,
  depth,
  expanded,
  metadataColumn,
  nowMs,
  pendingKinds,
  run,
}: {
  readonly active: boolean;
  readonly focused: boolean;
  readonly hiddenRowSummary: string | undefined;
  readonly depth: number;
  readonly expanded: boolean;
  readonly metadataColumn: boolean;
  readonly nowMs: number;
  readonly pendingKinds: readonly RequestKind[] | undefined;
  readonly run: RunView;
}): React.JSX.Element {
  // The tool count comes from the transcript. Only visible rows with
  // room for the metadata column need it. The session merges interests
  // in the same run and releases each when its scope closes.
  const { chat, runSession } = useSlashContext();
  useEffect(() => {
    if (!metadataColumn) return;
    const row = chat.child();
    row.sync(runSession.view.subscribe([{ id: run.id, fromSeq: 0 }]));
    return row.close;
  }, [chat, metadataColumn, run.id, runSession]);
  const { word: statusLabel, tone } = runStatus(run);
  // The turn's clock, while the view says one runs; a child between turns
  // or waiting on a person shows none.
  const elapsed =
    run.runStartedAt === null
      ? undefined
      : formatCompactDuration(nowMs - run.runStartedAt);
  const approval = pendingApprovalRowDisplay(pendingKinds);
  const positionLabel = formatLoopPositionLabel(run.turn);
  const modelLabel = run.parentId === null ? undefined : run.modelLabel;
  const metadataText = metadataColumn
    ? childRowMetadataText(run, elapsed)
    : undefined;
  const summary = run.description;
  const color = TONE_PAINT[tone].color;
  const rollup = expanded ? '' : nestedRollupLabel(run.rollup);
  return (
    <Box
      flexDirection="row"
      flexGrow={1}
      height={1}
      minWidth={0}
      overflowY="hidden"
    >
      <Text aria-hidden color={active ? COLOR_HINT : undefined}>
        {active ? ` ${TICK} ` : '   '}
      </Text>
      <Text aria-hidden color={color}>
        {'  '.repeat(depth)}
        {run.childIds.length > 0 ? `${expanded ? EXPANDED : COLLAPSED} ` : '  '}
        {CHILD_STATUS_MARKER}
      </Text>
      <RowSegment bold={active} color={color} flexShrink={1}>
        {run.label}
        {statusLabel ? ` ${statusLabel}` : ''}
        {positionLabel ? `${FACT_SEPARATOR}${positionLabel}` : ''}
        {modelLabel ? `${FACT_SEPARATOR}${modelLabel}` : ''}
        {!metadataColumn && elapsed ? `${FACT_SEPARATOR}${elapsed}` : ''}
      </RowSegment>
      {rollup ? (
        <RowSegment color={color} flexShrink={metadataColumn ? 0 : 1}>
          {` [${rollup}]`}
        </RowSegment>
      ) : null}
      {summary ? (
        <RowSegment dimColor flexShrink={2}>
          {`${FACT_SEPARATOR}${truncateSummaryToWidth(summary, SUBAGENT_SUMMARY_MAX_COLUMNS)}`}
        </RowSegment>
      ) : null}
      <ApprovalSegments approval={approval} />
      {focused && hiddenRowSummary ? (
        <RowSegment dimColor flexShrink={4}>
          {`${FACT_SEPARATOR}${hiddenRowSummary}`}
        </RowSegment>
      ) : null}
      {metadataText ? (
        <>
          <Spacer />
          <Box flexShrink={0} marginLeft={2}>
            <Text dimColor>{metadataText}</Text>
          </Box>
        </>
      ) : null}
    </Box>
  );
}

interface SubagentListProps {
  readonly activeRunId: RunId | undefined;
  readonly keyboardActive: boolean;
  readonly maxRows: number;
  readonly onCancel: () => void;
  readonly onFocusRun: (runId: RunId) => void;
  readonly onKillRun: (runId: RunId) => void;
  readonly rows: readonly SessionListRow[];
}

export function SubagentList(
  props: SubagentListProps,
): React.JSX.Element | null {
  const rows = props.rows;
  const pendingApprovals = useSignal(pendingApprovalKindsByRun);
  const highlighted = useSignal(childListHighlight);
  const items = useMemo<SelectItem<SessionListRow>[]>(
    () =>
      rows.map((row) => ({
        value: row,
        label: row.kind === 'group' ? row.label : row.run.label,
        disabled: row.kind === 'group',
      })),
    [rows],
  );
  const startedAts = useMemo(
    () =>
      rows.flatMap((row) =>
        row.kind === 'run' ? [row.run.runStartedAt ?? undefined] : [],
      ),
    [rows],
  );
  const selectedRow = rows.find(
    (row) => row.kind === 'run' && row.run.id === highlighted,
  );
  const nowMs = useLiveNowMsSince(startedAts);
  const { columns } = useWindowSize();
  const metadataColumn = columns >= CHILD_ROW_METADATA_MIN_COLUMNS;
  const contentRows = Math.max(0, props.maxRows - 1);
  useInput(
    (input, key) => {
      if (key.ctrl || key.meta || selectedRow?.kind !== 'run') return;
      const { run, expanded } = selectedRow;
      if (key.leftArrow || key.rightArrow || input === ' ') {
        const next = key.rightArrow || (!key.leftArrow && !expanded);
        actOnSurface({ kind: 'expand', runId: run.id, expanded: next });
      } else if (input === 'x') {
        const runId = killableRunId(run);
        if (runId) props.onKillRun(runId);
      }
    },
    { isActive: props.keyboardActive },
  );
  if (items.length === 0 || contentRows <= 0) return null;
  return (
    <Box
      flexDirection="column"
      height={contentRows}
      marginTop={1}
      overflowY="hidden"
      paddingX={1}
      width={metadataColumn ? columns : undefined}
    >
      <Select
        activeValue={rows.find(
          (row) => row.kind === 'run' && row.run.id === props.activeRunId,
        )}
        highlightedValue={selectedRow ?? null}
        hotkeys={false}
        isActive={props.keyboardActive}
        items={items}
        maxVisibleItems={contentRows}
        onCancel={props.onCancel}
        wrap={false}
        onHighlightChange={(row) => {
          if (row.kind === 'run') highlightChildListRun(row.run.id);
        }}
        onSelect={(row) => {
          if (row.kind === 'run') props.onFocusRun(row.run.id);
        }}
        renderItem={({ value: row }, state) =>
          row.kind === 'group' ? (
            <SelectGroupHeading text={row.label} />
          ) : (
            <SessionRow
              depth={row.depth}
              expanded={row.expanded}
              active={state.active}
              focused={state.focused}
              hiddenRowSummary={
                state.hiddenItemCount > 0
                  ? `+${formatResultCount(state.hiddenItemCount, 'row')}`
                  : undefined
              }
              metadataColumn={metadataColumn}
              nowMs={nowMs}
              pendingKinds={pendingApprovals.get(row.run.id)}
              run={row.run}
            />
          )
        }
      />
    </Box>
  );
}
