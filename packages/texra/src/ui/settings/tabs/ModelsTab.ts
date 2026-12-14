/**
 * The Models page: connect a model (subscriptions, then API keys), then choose
 * which models appear. Shows one section at a time; the subscriptions section
 * is the `subscriptions` slot the settings app composes in.
 */

import { html, css, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

// Local imports - shared styles
import type { SettingsSectionName } from '@texra/shared/settingsView/settingsTarget';
import { TexraElement } from '@ui/litBase';

// Local imports - settings view components (side-effect: register)
import '../components/profile/ProviderKeyList';
import '../components/profile/ModelSelectionList';

@customElement('models-tab')
export class ModelsTab extends TexraElement {
  static override styles = [
    TexraElement.styles,
    css`
      :host {
        display: block;
      }

      /* max-width and centering provided by .tab-content-container */
    `,
  ];

  @property({ attribute: false }) section: SettingsSectionName<'models'> =
    'subscriptions';

  private renderSection(): TemplateResult {
    switch (this.section) {
      case 'keys':
        return html`<provider-key-list></provider-key-list>`;
      case 'subscriptions':
        return html`<slot name="subscriptions"></slot>`;
      case 'models':
        return html`<model-selection-list></model-selection-list>`;
    }
  }

  override render(): TemplateResult {
    return html`
      <div class="models-container tab-content-container">
        ${this.renderSection()}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'models-tab': ModelsTab;
  }
}
