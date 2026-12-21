/**
 * PlanView component - renders the plan as a plain objective document
 * inside a collapsible panel.
 */

// Third-party imports
import { html, css, nothing, type TemplateResult } from 'lit';
import { preservedTextDeclarations } from '@ui/styles/controlStyles';
import { customElement, property } from 'lit/decorators.js';

// Local imports - shared styles
import type { Surface } from '@texra/shared/session/surface';
import { TexraElement } from '@ui/litBase';
import { activitySectionStyles } from './activitySection';
import { dispatchDisclosureToggle } from './disclosureToggle';
import type { RunId, Plan } from '@texra-ai/worldline/schemas';

// Web Awesome native components
import '@awesome.me/webawesome/dist/components/details/details.js';

/** The panel's key in `RunSurface.disclosures` for its run. */
const GROUP_KEY = 'plan';

/**
 * The panel's open state is the surface's (`RunSurface.disclosures`, under the run
 * and `GROUP_KEY`), like the dispatch card's: it survives a run switch and a
 * reload, and a toggle is dispatched, never kept here.
 */
@customElement('plan-view')
export class PlanView extends TexraElement {
  static override styles = [
    TexraElement.styles,
    activitySectionStyles,
    css`
      :host {
        display: block;
      }

      :host(:not([side])) {
        margin-block-start: var(--wa-space-xs);
      }

      .plan-body {
        max-height: 400px;
        overflow-y: auto;
      }

      :host([side]) .plan-body {
        max-height: none;
      }

      .plan-document {
        ${preservedTextDeclarations}
        unicode-bidi: plaintext;
        font-size: var(--font-size);
        line-height: var(--line-height-normal);
        color: var(--color-text-secondary);
        padding: var(--wa-space-3xs) 0 var(--wa-space-2xs);
      }

      :host([side]) .plan-document {
        padding-inline: var(--wa-space-xs);
      }
    `,
  ];

  @property({ type: Boolean }) side = false;
  @property({ attribute: false }) runId!: RunId;
  @property({ attribute: false }) controls!: Surface['runs'];
  @property({ attribute: false }) plan: Plan | null = null;

  private readonly handleToggle = (event: Event): void => {
    dispatchDisclosureToggle(this, event, this.runId, GROUP_KEY);
  };

  override render(): TemplateResult | typeof nothing {
    if (!this.plan) {
      return nothing;
    }
    const open =
      this.controls.get(this.runId)?.disclosures.get(GROUP_KEY) ?? this.side;

    // The body is kept to one line so the pre-wrap document gets no
    // template whitespace.
    // prettier-ignore
    return html`
      <wa-details
        class=${this.side ? 'activity-section' : 'panel-collapsible is-boxed'}
        summary="Plan"
        ?open=${open}
        @wa-show=${this.handleToggle}
        @wa-hide=${this.handleToggle}
      ><div class="plan-body"><div class="plan-document">${this.plan.objective}</div></div></wa-details>
    `;
  }
}
