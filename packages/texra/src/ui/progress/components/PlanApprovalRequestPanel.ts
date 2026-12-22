/** Plan request card: its objective, and the goal it would start. */

// Third-party imports
import { css, html, nothing, type CSSResult, type TemplateResult } from 'lit';
import { preservedTextDeclarations } from '@ui/styles/controlStyles';
import { customElement } from 'lit/decorators.js';

// Local imports - shared styles

// Local imports - shared utilities
import { PLAN_GOAL_COPY } from '@ui/copy/delegationApproval';
import { REQUEST_ASK } from '@ui/copy/requestCards';

// Local imports - base class
import { BaseRequestPanel } from './BaseRequestPanel';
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
    return REQUEST_ASK.plan(this.permission.data.goal !== undefined);
  }

  override render(): TemplateResult {
    const { plan, goal } = this.permission.data;

    return this.renderCard(
      // Kept to one line so the pre-wrap body gets no template whitespace.
      // prettier-ignore
      html`
        <div class="plan-request__objective" dir="auto">${plan.objective}</div>
        ${
          goal
            ? html`<div class="plan-request__goal-explanation">
                <div>${PLAN_GOAL_COPY.commands}</div>
                <div>${PLAN_GOAL_COPY.budget(goal.maxCostUsd)}</div>
                <div>${PLAN_GOAL_COPY.rounds}</div>
              </div>`
            : nothing
        }
      `,
    );
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'plan-approval-request-panel': PlanApprovalRequestPanel;
  }
}
