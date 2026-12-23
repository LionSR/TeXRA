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

const DEFAULT_GIT_AUTHOR_NAME = defaultIdentity(GIT_AUTHOR_NAME_SETTING);
const DEFAULT_GIT_AUTHOR_EMAIL = defaultIdentity(GIT_AUTHOR_EMAIL_SETTING);

@customElement('git-tab')
export class GitTab extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    css`
      :host {
        display: block;
      }

      .git-container {
        display: flex;
        flex-direction: column;
        gap: var(--wa-space-xs);
      }
    `,
  ];

  /** An emptied field resets to the default identity its placeholder shows. */
  private handleIdentityInputChange(event: Event, row: SettingRow): void {
    if (event.target instanceof WaInput)
      postSettingText(row, event.target.value ?? '');
  }

  override render(): TemplateResult {
    return html`
      <div class="git-container tab-content-container">
        <div class="settings-section">
          ${renderStateSettingToggleRow(GIT_MARK_COMMITS_SETTING, {
            disabled: hostState.get().settings === undefined,
          })}
          ${
            settingValue(GIT_MARK_COMMITS_SETTING)
              ? html`
                  ${renderSettingsRow({
                    label: 'Name',
                    labelFor: 'git-author-name',
                    control: html`<wa-input
                      id="git-author-name"
                      class="form-control-fill"
                      name="git-author-name"
                      autocomplete="name"
                      spellcheck="false"
                      ?disabled=${unavailableReason(GIT_AUTHOR_NAME_SETTING) !== undefined}
                      .value=${settingValue(GIT_AUTHOR_NAME_SETTING) ?? ''}
                      placeholder=${DEFAULT_GIT_AUTHOR_NAME}
                      @change=${(event: Event) =>
                        this.handleIdentityInputChange(
                          event,
                          GIT_AUTHOR_NAME_SETTING,
                        )}
                    ></wa-input>`,
                  })}
                  ${renderSettingsRow({
                    label: 'Email',
                    labelFor: 'git-author-email',
                    control: html`<wa-input
                      id="git-author-email"
                      class="form-control-fill"
                      name="git-author-email"
                      type="email"
                      inputmode="email"
                      autocomplete="email"
                      autocapitalize="off"
                      spellcheck="false"
                      dir="ltr"
                      ?disabled=${unavailableReason(GIT_AUTHOR_EMAIL_SETTING) !== undefined}
                      .value=${settingValue(GIT_AUTHOR_EMAIL_SETTING) ?? ''}
                      placeholder=${DEFAULT_GIT_AUTHOR_EMAIL}
                      @change=${(event: Event) =>
                        this.handleIdentityInputChange(
                          event,
                          GIT_AUTHOR_EMAIL_SETTING,
                        )}
                    ></wa-input>`,
                  })}
                `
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
