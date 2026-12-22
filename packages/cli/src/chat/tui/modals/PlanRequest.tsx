import { useContext } from 'react';
import { Text } from 'ink';

import { PLAN_GOAL_COPY } from '@ui/copy/delegationApproval';
import { REQUEST_ASK } from '@ui/copy/requestCards';

import {
  ConfirmCard,
  ConfirmCardFeedback,
  type RequestCardProps,
} from './ConfirmCard';
import { ScrollableModalText } from './ScrollableModalText';
import {
  joinFacts,
  type PlanApprovalRequest,
} from '@texra-ai/worldline/schemas';

export function PlanRequest(
  props: RequestCardProps<PlanApprovalRequest>,
): React.JSX.Element {
  const { plan, goal } = props.payload;
  return (
    <ConfirmCard
      availableRows={props.availableRows}
      title={REQUEST_ASK.plan(goal !== undefined)}
      kind="planApproval"
      grant={props.grant}
      onDecide={props.onDecide}
    >
      {(bodyRows, bodyWidth, compact) => (
        <PlanApprovalBody
          bodyRows={bodyRows}
          contentWidth={bodyWidth}
          compact={compact}
          notice={
            goal &&
            joinFacts([
              PLAN_GOAL_COPY.commands,
              PLAN_GOAL_COPY.budget(goal.maxCostUsd),
              PLAN_GOAL_COPY.rounds,
            ])
          }
          objective={plan.objective}
        />
      )}
    </ConfirmCard>
  );
}

function PlanApprovalBody({
  bodyRows,
  compact,
  contentWidth,
  notice,
  objective,
}: {
  readonly bodyRows: number;
  readonly compact: boolean;
  readonly contentWidth: number;
  /** What the goal would spend and do, on one row above the plan. */
  readonly notice: string | undefined;
  readonly objective: string;
}): React.JSX.Element {
  const feedbackMode = useContext(ConfirmCardFeedback);
  const shown = feedbackMode ? undefined : notice;
  return (
    <>
      {shown && <Text wrap="truncate-end">{shown}</Text>}
      <ScrollableModalText
        hiddenNoun="plan row"
        marginWhenSpacious={!compact}
        rows={bodyRows - (shown ? 1 : 0)}
        scrollHint="scroll plan"
        showScrollHints={!compact}
        text={objective}
        trimWrappedLeadingWhitespace
        width={contentWidth}
      />
    </>
  );
}
