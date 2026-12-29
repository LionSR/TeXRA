// The script popup: the calls a run's `script` call issued, painted from the
// shared script-stage model (`scriptStages` in `@texra-ai/worldline/transcript`), the one the
// progress view paints. A foreground surface like the Ctrl-T reader:
// row-budgeted, and Esc restores the conversation untouched. Its title is
// the card's summary line; each section lists its calls in issue order. Enter
// opens a call's child run (or the run asking under it); `s` stops a running
// call's agent, which the script sees as `Skipped`.

// Third-party imports
import { useMemo } from 'react';
import {
  runViewOf,
  formatResultCount,
  joinFacts,
} from '@texra-ai/worldline/schemas';
import { Box, Text, useInput, useWindowSize } from 'ink';
import { clampListIndex } from '@ui/wa/listInteraction';

// Local imports - TUI primitives
import {
  scriptStages,
  type ScriptCallView,
} from '@texra-ai/worldline/transcript';
import { isCtrlInput } from '@cli/tui/inputKeys';
import { ReaderPanel, readerLayout } from '@cli/tui/ui/BorderedPanel';
import { RowSegment } from '@cli/tui/ui/RowSegment';
import {
  CLOSE_HINT,
  KeyHints,
  LEFT_RIGHT_KEYS,
  TRANSCRIPT_HINT,
  UP_DOWN_KEYS,
  type KeyHint,
} from '@cli/tui/ui/KeyHints';
import {
  Select,
  SelectGroupHeading,
  type SelectItem,
} from '@cli/tui/ui/Select';
import { HOLLOW_DOT, REUSED, SECTION_MARK } from '@cli/tui/ui/glyphs';
import { TONE_PAINT } from '@cli/tui/ui/tonePaint';
import { safeTerminalText } from '@cli/runtime/terminal/terminalText';
import {
  SCRIPT_CALL_STATUS_LABEL,
  scriptCallLook,
  scriptCallSummary,
  scriptStageSummary,
} from '@ui/copy/scriptStage';

// Local imports - shared schemas and model
import { TALK_TO_AGENT, TASK_ACTIONS } from '@ui/copy/nestedRuns';
import type { IconName } from '@ui/wa/iconNames';

// Local imports - TUI state
import { scriptStageIndex, type ScriptPopupView } from '../state/cliState';
import { listing } from '../state/sessionView';
import { useScriptTranscript } from '../state/transcript';
import { useSignal } from '../state/useSignal';
import type { RunId, RunView } from '@texra-ai/worldline/schemas';

/** The terminal marker of each glyph a call's look carries of its own
 *  (`scriptCallLook`); any other look shows its tone's marker. */
const GLYPH_MARKER: Partial<Record<IconName, string>> = {
  'circle-dot': HOLLOW_DOT,
  'clock-rotate-left': REUSED,
};

/** The run Enter opens for a call: the one asking under it, else its own. */
const runToOpen = (call: ScriptCallView | null | undefined) =>
  call?.askingRunId ?? call?.child?.id;

function CallRow({
  call,
}: {
  readonly call: ScriptCallView;
}): React.JSX.Element {
  const last = scriptCallSummary(call);
  const look = scriptCallLook(call);
  const paint = TONE_PAINT[look.tone];
  return (
    <Box flexDirection="row" height={1} minWidth={0} overflowY="hidden">
      <Box flexShrink={0} width={3} paddingLeft={1}>
        <Text aria-hidden color={paint.color}>
          {(look.glyph && GLYPH_MARKER[look.glyph]) ?? paint.marker}
        </Text>
      </Box>
      <RowSegment flexShrink={1}>
        {joinFacts([
          safeTerminalText(call.label),
          // The mark already says a call completed; the rest are worth words.
          call.status !== 'completed' && SCRIPT_CALL_STATUS_LABEL[call.status],
        ])}
      </RowSegment>
      {last ? (
        <RowSegment
          color={
            call.detail?.kind === 'error' ? TONE_PAINT.danger.color : undefined
          }
          dimColor={call.detail?.kind !== 'error'}
          // The detail gives up its columns before the label does.
          flexShrink={1000}
        >{`  ${safeTerminalText(last)}`}</RowSegment>
      ) : null}
    </Box>
  );
}

interface ScriptStagePopupProps {
  readonly availableRows: number;
  /** The run whose transcript holds the script stages. */
  readonly runId: RunId;
  readonly view: ScriptPopupView;
  readonly onClose: () => void;
  readonly onFocusRun: (runId: RunId) => void;
  /** Stop a call's agent (`run.stop` of the call's child). */
  readonly onStop: (child: Pick<RunView, 'id' | 'createdAt'>) => void;
  readonly onOpenTranscript: (runId: RunId) => void;
  readonly onViewChange: (patch: Partial<ScriptPopupView>) => void;
}

export function ScriptStagePopup({
  availableRows,
  onClose,
  onFocusRun,
  onOpenTranscript,
  onStop,
  onViewChange,
  runId,
  view,
}: ScriptStagePopupProps): React.JSX.Element | null {
  const { columns } = useWindowSize();
  const session = useSignal(listing);
  const transcript = useScriptTranscript(runId);
  const run = runViewOf(session, runId);
  // Select the stage before projecting its calls, sections, costs and child previews.
  const stages = transcript?.stages ?? [];
  const stageIndex = scriptStageIndex(stages, view.stageId);
  const selected = stages[stageIndex];
  const { stage, items } = useMemo(() => {
    const [stage] =
      run && transcript && selected
        ? scriptStages(
            {
              childIds: run.childIds,
              transcript: {
                stages: [selected],
                rows: transcript.rows,
              },
            },
            session,
          )
        : [];
    const items: SelectItem<ScriptCallView | null>[] = [];
    for (const section of stage?.sections ?? []) {
      if (section.title !== null)
        items.push({
          value: null,
          label: `${SECTION_MARK} ${section.title}`,
          disabled: true,
        });
      for (const call of section.calls)
        items.push({ value: call, label: call.id });
    }
    return { stage, items };
  }, [run, selected, session, transcript]);
  const remembered =
    view.selectedId === undefined
      ? undefined
      : stage?.calls.find((candidate) => candidate.id === view.selectedId);
  const call = remembered ?? stage?.calls[0];
  const stoppable = call?.stoppable === true;
  const target = runToOpen(call);

  // Enter focuses the run: the one asking, else an agent's own stream,
  // where the input talks to it.
  let enterAction = 'open';
  if (call?.askingRunId !== undefined) enterAction = 'review';
  else if (call?.talkable === true) enterAction = TALK_TO_AGENT.toLowerCase();
  const hints: KeyHint[] = [
    ...(stages.length > 1 ? [{ key: LEFT_RIGHT_KEYS, action: 'script' }] : []),
    { key: UP_DOWN_KEYS, action: 'select' },
    ...(target !== undefined
      ? [
          {
            key: 'Enter',
            action: enterAction,
          },
        ]
      : []),
    ...(stoppable
      ? [{ key: 's', action: TASK_ACTIONS.stopAgent.toLowerCase() }]
      : []),
    TRANSCRIPT_HINT,
    CLOSE_HINT,
  ];
  const title = joinFacts([
    'Script',
    stages.length > 1 && `${stageIndex + 1}/${stages.length}`,
    (stage && scriptStageSummary(stage)) ||
      formatResultCount(stage?.calls.length ?? 0, 'call'),
  ]);
  // The focused call's facts take a row under the list when any call has
  // some, so the popup keeps its height as the selection moves.
  const hasFacts = stage?.calls.some(({ facts }) => facts.length > 0) ?? false;
  const layout = readerLayout({
    availableRows,
    extraRows: hasFacts ? 1 : 0,
    frameWidth: columns,
    hints,
    title,
  });
  const width = layout.contentWidth;

  useInput((input, key) => {
    if (isCtrlInput(input, key, 't')) {
      onOpenTranscript(runId);
      return;
    }
    if (key.ctrl || key.meta) return;
    if (items.length === 0 && key.escape) {
      onClose();
      return;
    }
    if ((key.leftArrow || key.rightArrow) && stages.length > 1) {
      const next = clampListIndex(
        stageIndex + (key.rightArrow ? 1 : -1),
        stages.length,
      );
      onViewChange({ stageId: stages[next]?.id, selectedId: undefined });
      return;
    }
    if (input === 's' && stoppable && call.child) onStop(call.child);
  });

  return (
    <ReaderPanel
      footer={<KeyHints hints={hints} wrap />}
      layout={layout}
      title={title}
    >
      <Box flexDirection="column" width={width}>
        {items.length === 0 ? (
          <Text dimColor>No calls yet</Text>
        ) : (
          <Select
            arrowsOnly
            highlightedValue={call ?? null}
            items={items}
            maxVisibleItems={Math.max(1, layout.bodyRows)}
            onCancel={onClose}
            onHighlightChange={(next) => onViewChange({ selectedId: next?.id })}
            onSelect={(next) => {
              const open = runToOpen(next);
              if (open !== undefined) onFocusRun(open);
            }}
            renderItem={({ value, label }) =>
              value ? (
                <CallRow call={value} />
              ) : (
                <SelectGroupHeading text={safeTerminalText(label)} />
              )
            }
            showOverflow
          />
        )}
        {hasFacts ? (
          <Box height={1} overflowY="hidden">
            <Text dimColor wrap="truncate-end">
              {safeTerminalText(joinFacts(call?.facts ?? []))}
            </Text>
          </Box>
        ) : null}
      </Box>
    </ReaderPanel>
  );
}
