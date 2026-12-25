import { Box, Spacer, Text, useInput, useWindowSize } from 'ink';
import { useEffect } from 'react';

import { Select, SelectGroupHeading } from '@cli/tui/ui/Select';
import { RowSegment } from '@cli/tui/ui/RowSegment';
import { COLOR_HINT } from '@cli/tui/ui/colors';
import {
  COLLAPSED,
  EXPANDED,
  STATUS_DOT,
  TICK,
  TOKENS_GENERATED,
} from '@cli/tui/ui/glyphs';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import { useLiveNowMs } from '@cli/tui/useLiveNowMs';
import { truncateSummaryToWidth } from '@cli/runtime/terminal/terminalText';
import { nestedRollupLabel } from '@ui/copy/nestedRuns';
import { runStatus } from '@ui/copy/runStatus';

import { useSlashContext } from '../commands/slashRegistry';
import { runLabelOf } from '../state/sessionRunState';
import { canStopChild } from '../state/sessionView';
import {
  actOnSurface,
  childListHighlight,
  highlightChildListRun,
  type SessionList,
} from '../state/cliState';
import { requestsForRun } from '@texra-ai/worldline/transcript';
import { REQUEST_NOUN } from '@ui/copy/requestCards';
import { useSignal } from '../state/useSignal';
import {
  isChildRun,
  FACT_SEPARATOR,
  formatCompactDuration,
  formatCompactTokenCount,
  formatResultCount,
  joinFacts,
  type PendingRequest,
  type RunId,
  type RunView,
  turnStartedAt,
} from '@texra-ai/worldline/schemas';

const SUBAGENT_SUMMARY_MAX_COLUMNS = 100;

/** A steady marker, so list updates never animate the whole live region. */
const CHILD_STATUS_MARKER = `${STATUS_DOT} `;

/** Terminal width below which the right-aligned metadata column is dropped
 *  and rows keep their inline elapsed, so identity is not crowded out. */
const CHILD_ROW_METADATA_MIN_COLUMNS = 60;

/** Right-aligned metadata column for a child row: elapsed time, the number of
 *  tool calls the child has made, and its generated tokens so far (e.g.
 *  `2m 30s · 5 tool calls · ↓40k`); a subagent with no tool calls yet just
 *  shows elapsed/tokens.
 *  Output tokens are the "work produced" figure — deliberately not the
 *  context-fill number the status bar reports for the focused stream. */
function childRowMetadataText(
  run: Pick<RunView, 'toolCalls' | 'usage'>,
  elapsed: string | undefined,
): string | undefined {
  const toolCalls =
    run.toolCalls > 0
      ? formatResultCount(run.toolCalls, 'tool call')
      : undefined;
  const { outputTokens } = run.usage;
  const tokens =
    outputTokens > 0
      ? `${TOKENS_GENERATED}${formatCompactTokenCount(outputTokens)}`
      : undefined;
  return joinFacts([elapsed, toolCalls, tokens]) || undefined;
}

interface SegmentStyle {
  readonly bold?: boolean;
  readonly color?: string;
}

function ApprovalSegments({
  pending,
  bold,
  color,
}: SegmentStyle & {
  readonly pending: readonly PendingRequest[];
}): React.JSX.Element | null {
  const first = pending[0];
  if (!first) return null;
  return (
    <>
      <Box flexShrink={0}>
        <Text
          bold={bold}
          color={color}
        >{`${FACT_SEPARATOR}${REQUEST_NOUN[first.payload.kind]}`}</Text>
      </Box>
      {pending.length > 1 ? (
        <RowSegment bold={bold} color={color} flexShrink={3}>
          {` +${pending.length - 1}`}
        </RowSegment>
      ) : null}
    </>
  );
}

function SessionRow({
  active,
  overflowText,
  depth,
  expanded,
  metadataColumn,
  pending,
  run,
}: {
  readonly active: boolean;
  readonly overflowText: string | undefined;
  readonly depth: number;
  readonly expanded: boolean;
  readonly metadataColumn: boolean;
  readonly pending: readonly PendingRequest[];
  readonly run: RunView;
}): React.JSX.Element {
  // The tool count comes from the transcript. Only visible rows with
  // room for the metadata column need it. The session merges interests
  // in the same run and releases each when its scope closes.
  const { chat, runSession } = useSlashContext();
  useEffect(() => {
    if (!metadataColumn) return;
    const row = chat.child();
    row.sync(runSession.view.subscribe([run.id]));
    return row.close;
  }, [chat, metadataColumn, run.id, runSession]);
  const { word: statusLabel, tone } = runStatus(run);
  // The turn's clock, while the view says one runs; a child between turns
  // or waiting on a person shows none.
  const startedAt = turnStartedAt(run);
  const nowMs = useLiveNowMs(startedAt !== null, startedAt);
  const elapsed =
    startedAt === null ? undefined : formatCompactDuration(nowMs - startedAt);
  const modelLabel = isChildRun(run) ? run.modelLabel : undefined;
  const metadataText = metadataColumn
    ? childRowMetadataText(run, elapsed)
    : undefined;
  const label = runLabelOf(run);
  // An agent goes by its name, with what it was asked beside it; another
  // task's label is its title already.
  const summary = label === run.title ? undefined : run.title;
  const color = TONE_PAINT[tone].color;
  const rollup = expanded ? '' : nestedRollupLabel(run.rollup.dispatched);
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
        {label}
        {statusLabel ? `${FACT_SEPARATOR}${statusLabel}` : ''}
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
      <ApprovalSegments pending={pending} />
      {overflowText ? (
        <RowSegment dimColor flexShrink={4}>
          {`${FACT_SEPARATOR}${overflowText}`}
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
  readonly contentRows: number;
  readonly onCancel: () => void;
  readonly onFocusRun: (runId: RunId) => void;
  readonly onStopRun: (run: RunView) => void;
  readonly list: SessionList;
}

export function SubagentList(props: SubagentListProps): React.JSX.Element {
  const { list, activeRunId, contentRows } = props;
  const highlighted = useSignal(childListHighlight);
  const selectedRow = highlighted && list.runs.get(highlighted);
  const { columns } = useWindowSize();
  const metadataColumn = columns >= CHILD_ROW_METADATA_MIN_COLUMNS;
  useInput((input, key) => {
    if (key.ctrl || key.meta || !selectedRow) return;
    const { run, expanded } = selectedRow;
    if (key.leftArrow || key.rightArrow || input === ' ') {
      const next = key.rightArrow || (!key.leftArrow && !expanded);
      actOnSurface({ kind: 'expand', runId: run.id, expanded: next });
    } else if (input === 'x' && canStopChild(run)) props.onStopRun(run);
  });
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
        activeValue={activeRunId && list.runs.get(activeRunId)}
        highlightedValue={selectedRow ?? null}
        arrowsOnly
        items={list.items}
        maxVisibleItems={contentRows}
        onCancel={props.onCancel}
        onHighlightChange={(row) => {
          if (typeof row !== 'string') highlightChildListRun(row.run.id);
        }}
        onSelect={(row) => {
          if (typeof row !== 'string') props.onFocusRun(row.run.id);
        }}
        renderItem={({ value: row }, state) =>
          typeof row === 'string' ? (
            <SelectGroupHeading text={row} />
          ) : (
            <SessionRow
              depth={row.depth}
              expanded={row.expanded}
              active={state.active}
              overflowText={state.overflowText}
              metadataColumn={metadataColumn}
              pending={requestsForRun(list.requests, row.run.id)}
              run={row.run}
            />
          )
        }
      />
    </Box>
  );
}
