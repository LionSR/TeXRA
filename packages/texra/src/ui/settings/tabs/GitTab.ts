/** The identity agent commits carry. */

import { html, css, nothing, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';

// Local imports - shared styles
import {
  GIT_AUTHOR_EMAIL_SETTING,
  GIT_AUTHOR_NAME_SETTING,
  GIT_MARK_COMMITS_SETTING,
  type SettingRow,
} from '@texra-ai/worldline/schemas';
import WaInput from '@awesome.me/webawesome/dist/components/input/input.js';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import { renderSettingsRow } from '@ui/wa/settingsSection';
import { TexraSignalElement } from '@ui/litBase';

// Local imports - catalog-driven settings rows
import {
  postSettingText,
  renderStateSettingToggleRow,
} from '../components/shared/stateSettingRows';
import { hostState, settingValue, unavailableReason } from '../settingsState';

/** The identity agent commits use while a field is blank: the default
 *  TeXRA's catalog gives the row (the harness names none). */
function defaultIdentity(row: SettingRow<string | undefined>): string {
  const value = TEXRA_SETTINGS.catalog.defaultOf(row.key);
  return typeof value === 'string' ? value : '';
}

@customElement('git-tab')
export class GitTab extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    css`
      :host {
        display: block;
      }
    `,
  ];

  /** One identity field; emptied, it resets to the default its placeholder
   *  shows. */
  private renderIdentity(
    label: 'Name' | 'Email',
    row: SettingRow<string | undefined>,
  ): TemplateResult {
    const email = label === 'Email';
    const id = `git-author-${label.toLowerCase()}`;
    return renderSettingsRow({
      label,
      labelFor: id,
      control: html`<wa-input
        id=${id}
        class="form-control-fill"
        name=${id}
        type=${email ? 'email' : 'text'}
        inputmode=${email ? 'email' : nothing}
        autocomplete=${email ? 'email' : 'name'}
        autocapitalize=${email ? 'off' : nothing}
        spellcheck="false"
        dir=${email ? 'ltr' : nothing}
        ?disabled=${unavailableReason(row) !== undefined}
        .value=${settingValue(row) ?? ''}
        placeholder=${defaultIdentity(row)}
        @change=${(event: Event) => {
          if (event.target instanceof WaInput)
            postSettingText(row, event.target.value ?? '');
        }}
      ></wa-input>`,
    });
  }

  override render(): TemplateResult {
    return html`
      <div class="tab-content-container">
        <div class="settings-section">
          ${renderStateSettingToggleRow(GIT_MARK_COMMITS_SETTING, {
            disabled: hostState.get().settings === undefined,
          })}
          ${
            settingValue(GIT_MARK_COMMITS_SETTING)
              ? html`${this.renderIdentity('Name', GIT_AUTHOR_NAME_SETTING)}
                ${this.renderIdentity('Email', GIT_AUTHOR_EMAIL_SETTING)}`
              : nothing
          }
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'git-tab': GitTab;
  }
}
