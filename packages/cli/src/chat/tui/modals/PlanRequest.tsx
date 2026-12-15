import { useContext } from 'react';
import { Box, Text, useWindowSize } from 'ink';

import { BORDERED_PANEL_CHROME_COLUMNS } from '@cli/tui/ui/BorderedPanel';
import { REQUEST_ACTIONS } from '@texra/shared/session/surfaceDecision';
import { PLAN_GOAL_COPY } from '@ui/copy/delegationApproval';
import { REQUEST_ASK } from '@ui/copy/requestCards';

import {
  ConfirmCard,
  ConfirmCardFeedback,
  type RequestCardProps,
} from './ConfirmCard';
import { ScrollableModalText } from './ScrollableModalText';
import {
  confirmCardCompactChromeRows,
  isCompactConfirmCard,
  type ConfirmCardKeyRow,
} from './ConfirmCardState';
import type { PlanApprovalRequest } from '@texra-ai/worldline/schemas';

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

export function PlanRequest(
  props: RequestCardProps<PlanApprovalRequest>,
): React.JSX.Element {
  const { columns } = useWindowSize();
  const { availableRows, onDecide, payload } = props;
  const compact = isCompactConfirmCard(availableRows);
  // A compact card pins the notice above the plan, so the goal keys show
  // only while the card, with them among its hints, keeps a row for the
  // notice and one for the plan.
  const budget = PLAN_GOAL_COPY.budget(payload.maxCostUsd);
  const width = compact ? columns : columns - BORDERED_PANEL_CHROME_COLUMNS;
  const goalActionVisible =
    // Leave room for the ellipsis when the rest of the notice is clipped.
    width > budget.length &&
    (!compact ||
      availableRows -
        confirmCardCompactChromeRows({
          kind: 'planApproval',
          title: REQUEST_ASK.plan,
          columns,
          extraActions: PLAN_APPROVAL_GOAL_ACTIONS,
        }) >
        1);

  return (
    <ConfirmCard
      availableRows={availableRows}
      title={REQUEST_ASK.plan}
      kind="planApproval"
      extraActions={goalActionVisible ? PLAN_APPROVAL_GOAL_ACTIONS : []}
      onDecide={onDecide}
    >
      {(bodyRows, bodyWidth) => (
        <PlanApprovalBody
          bodyRows={bodyRows}
          contentWidth={bodyWidth}
          compact={compact}
          goalActionVisible={goalActionVisible}
          budget={budget}
          objective={payload.plan.objective}
        />
      )}
    </ConfirmCard>
  );
}

function PlanApprovalBody({
  bodyRows,
  compact,
  contentWidth,
  goalActionVisible,
  objective,
  budget,
}: {
  readonly budget: string;
  readonly bodyRows: number;
  readonly compact: boolean;
  readonly contentWidth: number;
  readonly goalActionVisible: boolean;
  readonly objective: string;
}): React.JSX.Element {
  const feedbackMode = useContext(ConfirmCardFeedback);
  const goalNotice = goalActionVisible && !feedbackMode && (
    <Box width={contentWidth}>
      <Text wrap="truncate-end">
        {budget} · {PLAN_GOAL_COPY.cliNotice}
      </Text>
    </Box>
  );
  // The notice is pinned outside the scroll region in both layouts so the
  // `r run as goal` action can never outlive its scope notice; the compact
  // card shows it above the plan with no margin, and its plan text has no
  // margins or scroll hints.
  let goalNoticeRows = 0;
  if (goalNotice) {
    goalNoticeRows = compact ? 1 : 1 + GOAL_NOTICE_MARGIN_ROWS;
  }

  return (
    <>
      {compact && goalNotice}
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
      {!compact && goalNotice && (
        <Box flexDirection="column" marginTop={GOAL_NOTICE_MARGIN_ROWS}>
          {goalNotice}
        </Box>
      )}
    </>
  );
}
