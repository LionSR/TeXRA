import { useContext } from 'react';
import { Box, Text, useWindowSize } from 'ink';

import { COLOR_INFO } from '@cli/tui/ui/colors';
import { clampModalWidth, confirmCardContentWidth } from '@cli/tui/ui/theme';
import {
  REQUEST_ACTIONS,
  type SurfaceDecision,
} from '@texra/shared/session/surfaceDecision';
import { PLAN_GOAL_COPY } from '@ui/copy/delegationApproval';
import { REQUEST_ASK } from '@ui/copy/requestCards';

import { ConfirmCard, ConfirmCardFeedback } from './ConfirmCard';
import { ScrollableModalText } from './ScrollableModalText';
import {
  confirmCardCompactChromeRows,
  type ConfirmCardKeyRow,
} from './ConfirmCardState';
import type { PlanApprovalRequest } from '@texra-ai/worldline/schemas';

interface PlanRequestProps {
  readonly availableRows: number;
  readonly payload: PlanApprovalRequest;
  readonly onDecide: (decision: SurfaceDecision) => void;
}

const COMPACT_PLAN_APPROVAL_MAX_ROWS = 9;
/** The blank row above the spacious card's goal notice. */
const GOAL_NOTICE_MARGIN_ROWS = 1;
const PLAN_APPROVAL_HIDDEN_NOUN = 'plan row';
/** Run as goal: `r` auto-approves commands only; `a`, the card's key handlers'
 *  "approve broadly" key, also approves edits and agent work. Each has a
 *  short form, so both fit beside y and n on a narrow card. */
const PLAN_APPROVAL_GOAL_ACTIONS: readonly ConfirmCardKeyRow[] = [
  {
    key: 'r',
    action: PLAN_GOAL_COPY.action.toLowerCase(),
    compact: 'goal',
    decision: REQUEST_ACTIONS.planApproval.r,
  },
  {
    key: 'a',
    action: 'goal, approve all',
    compact: 'all work',
    decision: REQUEST_ACTIONS.planApproval.a,
  },
];

/** The run-as-goal notice on one row of the card's content width. */
function PlanApprovalGoalNotice(props: {
  readonly width: number;
}): React.JSX.Element {
  return (
    <Box width={Math.max(1, props.width)}>
      <Text wrap="truncate-end">{PLAN_GOAL_COPY.cliNotice}</Text>
    </Box>
  );
}

export function PlanRequest(props: PlanRequestProps): React.JSX.Element {
  const { columns } = useWindowSize();
  const { availableRows, onDecide, payload } = props;
  const compact =
    availableRows > 0 && availableRows <= COMPACT_PLAN_APPROVAL_MAX_ROWS;
  // A compact card pins the notice above the plan, so the goal keys show
  // only while the card, with them among its hints, keeps a row for the
  // notice and one for the plan.
  const goalActionVisible =
    !compact ||
    availableRows -
      confirmCardCompactChromeRows({
        kind: 'planApproval',
        title: REQUEST_ASK.plan,
        columns,
        extraActions: PLAN_APPROVAL_GOAL_ACTIONS,
      }) >
      1;

  return (
    <ConfirmCard
      availableRows={availableRows}
      color={COLOR_INFO}
      compact={compact}
      title={REQUEST_ASK.plan}
      kind="planApproval"
      extraActions={goalActionVisible ? PLAN_APPROVAL_GOAL_ACTIONS : []}
      onDecide={onDecide}
    >
      {(bodyRows) => (
        <PlanApprovalBody
          bodyRows={bodyRows}
          compact={compact}
          goalActionVisible={goalActionVisible}
          objective={payload.plan.objective}
        />
      )}
    </ConfirmCard>
  );
}

function PlanApprovalBody({
  bodyRows,
  compact,
  goalActionVisible,
  objective,
}: {
  readonly bodyRows: number;
  readonly compact: boolean;
  readonly goalActionVisible: boolean;
  readonly objective: string;
}): React.JSX.Element {
  const { columns } = useWindowSize();
  const feedbackMode = useContext(ConfirmCardFeedback);
  const contentWidth = compact
    ? clampModalWidth(columns)
    : confirmCardContentWidth(columns);
  const goalNoticeVisible = goalActionVisible && !feedbackMode;
  // The notice is pinned outside the scroll region in both layouts so the
  // `r run as goal` action can never outlive its scope notice; the compact
  // card shows it above the plan with no margin, and its plan text has no
  // margins or scroll hints.
  let goalNoticeRows = 0;
  if (goalNoticeVisible) {
    goalNoticeRows = compact ? 1 : 1 + GOAL_NOTICE_MARGIN_ROWS;
  }

  return (
    <>
      {compact && goalNoticeVisible && (
        <PlanApprovalGoalNotice width={contentWidth} />
      )}
      <ScrollableModalText
        hiddenNoun={PLAN_APPROVAL_HIDDEN_NOUN}
        marginWhenSpacious={!compact}
        rows={bodyRows - goalNoticeRows}
        scrollHint="scroll plan"
        showScrollHints={!compact}
        text={objective}
        trimWrappedLeadingWhitespace
        width={contentWidth}
      />
      {!compact && goalNoticeVisible && (
        <Box flexDirection="column" marginTop={GOAL_NOTICE_MARGIN_ROWS}>
          <PlanApprovalGoalNotice width={contentWidth} />
        </Box>
      )}
    </>
  );
}
