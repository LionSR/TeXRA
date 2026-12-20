/** Plan request card: "Approve this plan", its objective, Run as Goal. */

// Third-party imports
import { css, html, type CSSResult, type TemplateResult } from 'lit';
import { preservedTextDeclarations } from '@ui/styles/controlStyles';
import { customElement } from 'lit/decorators.js';

// Local imports - shared styles

// Local imports - shared utilities
import { REQUEST_ACTIONS } from '@texra/shared/session/surfaceDecision';
import { PLAN_GOAL_COPY } from '@ui/copy/delegationApproval';
import { REQUEST_ASK } from '@ui/copy/requestCards';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';

// Local imports - base class
import { BaseRequestPanel, type RunGrant } from './BaseRequestPanel';
import { detailTextDeclarations } from '@ui/styles/commonViewStyles';

const planApprovalRequestPanelStyles: CSSResult = css`
  .plan-request__objective {
    margin: var(--wa-space-2xs) 0;
    color: var(--wa-color-text-normal);
    line-height: var(--line-height-normal);
    ${preservedTextDeclarations}
  }

  .plan-request__goal-explanation {
    ${detailTextDeclarations}
  }
`;

@customElement('plan-approval-request-panel')
export class PlanApprovalRequestPanel extends BaseRequestPanel<'planApproval'> {
  static override styles = [
    BaseRequestPanel.styles,
    planApprovalRequestPanelStyles,
  ];

  protected override renderAsk(): string {
    return REQUEST_ASK.plan;
  }

  // A plan's broad approval is its goal's (`REQUEST_ACTIONS.planApproval`,
  // whose `a` the CLI card binds), not the run grant that answers it.
  protected override get grant(): RunGrant | null {
    return null;
  }

  protected override handleExtraKey(key: string): boolean {
    if (key !== 'r') return false;
    this.emitAction(REQUEST_ACTIONS.planApproval.r);
    return true;
  }

  override render(): TemplateResult {
    const { plan, maxCostUsd } = this.permission.data;

    return this.renderCard(
      // Kept to one line so the pre-wrap body gets no template whitespace.
      // prettier-ignore
      html`
        <div class="plan-request__objective" dir="auto">${plan.objective}</div>
        <div class="plan-request__goal-explanation">
          <strong>${PLAN_GOAL_COPY.action}</strong>
          ${PLAN_GOAL_COPY.progressViewExplanation}
          <div>
            <strong>${PLAN_GOAL_COPY.budget(maxCostUsd)}</strong>
            ${maxCostUsd > 0 ? 'Checked between rounds. The last round can exceed the budget.' : ''}
          </div>
        </div>
      `,
      renderLabeledActionButton({
        icon: 'rocket',
        text: PLAN_GOAL_COPY.action,
        shortcut: 'r',
        action: 'approve_and_goal',
        onClick: () => this.emitAction(REQUEST_ACTIONS.planApproval.r),
      }),
    );
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'plan-approval-request-panel': PlanApprovalRequestPanel;
  }
}
