import '@awesome.me/webawesome/dist/components/details/details.js';
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import {
  AGENT_SKILLS_ENABLED_SETTING,
  ActiveSkillSourceScopeSchema,
  type ActiveSkillSourceScope,
  type SkillDisplayItem,
  DISABLED_SKILLS_SETTING,
  DISABLED_SKILL_SOURCES_SETTING,
} from '@texra-ai/worldline/schemas';
import WaSwitch from '@awesome.me/webawesome/dist/components/switch/switch.js';
import { askHost } from '@ui/settings/settingsHost';
import { TexraSignalElement } from '@ui/litBase';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import { PLUGINS_PAGE } from '@ui/copy/plugins';
import {
  SKILL_SOURCE_LABEL,
  skillLoadIssuesLabel,
  skillSourceToggleLabel,
} from '@ui/copy/skills';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import { renderLoadingState } from '@ui/wa/loadingState';
import { renderSettingsToggleRow } from '@ui/wa/settingsSection';
import { renderToneLine, statusMarkStyles } from '@ui/wa/statusIcons';
import { renderStateSettingToggleRow } from '../components/shared/stateSettingRows';
import { catalogDetailStyles } from '../components/shared/catalogDetailStyles';
import { hostState, settingValue, unavailableReason } from '../settingsState';
import type { SettingsCatalogItem } from '../components/shared/SettingsCatalog';
import '../components/shared/SettingsCatalog';

@customElement('skills-tab')
export class SkillsTab extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    catalogDetailStyles,
    statusMarkStyles,
    css`
      :host {
        display: block;
      }
      settings-catalog {
        /* Leave room for the master switch and the source/issue disclosures. */
        --catalog-height: clamp(12rem, calc(100dvh - 30rem), 24rem);
      }
      .catalog-detail-name {
        margin-block-end: calc(var(--wa-space-2xs) + var(--wa-space-xs));
      }
      .skill-meta {
        display: grid;
        gap: var(--wa-space-2xs);
        margin-block: var(--wa-space-s);
        font-size: var(--font-size);
      }
      .skill-meta dt {
        font-weight: var(--font-weight-medium);
        color: var(--color-text-secondary);
      }
      .skill-path {
        margin: 0 0 var(--wa-space-xs);
        min-width: 0;
        overflow-wrap: anywhere;
        ${captionDeclarations}
      }
      .skill-issues {
        display: block;
        font-size: var(--font-size);
        margin-block: var(--wa-space-xs);
      }
      .skill-issues ul {
        margin: 0;
        padding-inline-start: var(--wa-space-m);
        overflow-wrap: anywhere;
      }
      .skill-sources {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
        gap: var(--wa-space-xs);
      }
      .skill-source-settings {
        display: block;
        margin-block-start: var(--wa-space-xs);
      }
    `,
  ];
  @state() private selectedKey: string | null = null;

  /** Whether a skill or a source can be switched: skills are on, and a
   *  project is open to hold the lists. The master switch says why not. */
  private get switchable(): boolean {
    return (
      settingValue(AGENT_SKILLS_ENABLED_SETTING) &&
      unavailableReason(DISABLED_SKILLS_SETTING) === undefined
    );
  }

  /** A delta, not the list: the host applies it to the list it holds, so a
   *  second switch before this one's state returns cannot undo it. */
  private setEnabled(
    key:
      | typeof DISABLED_SKILLS_SETTING.key
      | typeof DISABLED_SKILL_SOURCES_SETTING.key,
    item: string,
    enabled: boolean,
  ): void {
    askHost((host) => host.setSkillEnabled({ key, item, enabled }));
  }

  private renderSourceToggle(scope: ActiveSkillSourceScope): TemplateResult {
    return html`<wa-switch
      id=${`skill-source-${scope}`}
      .checked=${live(
        !settingValue(DISABLED_SKILL_SOURCES_SETTING).includes(scope),
      )}
      ?disabled=${!this.switchable}
      @change=${(event: Event) => {
        if (event.target instanceof WaSwitch)
          this.setEnabled(
            DISABLED_SKILL_SOURCES_SETTING.key,
            scope,
            event.target.checked,
          );
      }}
      >${skillSourceToggleLabel(scope)}</wa-switch
    >`;
  }

  private catalogItem(item: SkillDisplayItem): SettingsCatalogItem {
    return {
      key: item.path,
      name: item.name,
      group: SKILL_SOURCE_LABEL[item.scope],
      searchText: `${item.description} ${item.path}`,
      control: renderIconActionButton({
        id: `skill-enabled-${encodeURIComponent(item.path)}`,
        className: 'catalog-row-toggle',
        icon: item.enabled ? 'eye' : 'eye-slash',
        label: `Use ${item.name}`,
        pressed: item.enabled,
        tooltip: item.enabled
          ? PLUGINS_PAGE.availableToAgents
          : 'Unavailable to agents',
        disabled: !this.switchable || item.locked,
        onClick: (event) => {
          event.stopPropagation();
          this.setEnabled(
            DISABLED_SKILLS_SETTING.key,
            item.name,
            !item.enabled,
          );
        },
      }),
    };
  }

  private renderDetail(item: SkillDisplayItem): TemplateResult {
    return html`<section slot="detail" aria-labelledby="skill-detail-name">
      <h3 class="catalog-detail-name" id="skill-detail-name">${item.name}</h3>
      <p class="catalog-detail-description">
        ${item.description
          .split(/`([^`]+)`/)
          .map((part, index) =>
            index % 2 ? html`<code>${part}</code>` : part,
          )}
      </p>
      ${renderSettingsToggleRow({
        label: PLUGINS_PAGE.availableToAgents,
        checked: item.enabled,
        disabled: !this.switchable || item.locked,
        onChange: (checked) =>
          this.setEnabled(DISABLED_SKILLS_SETTING.key, item.name, checked),
      })}
      <dl class="skill-meta">
        <dt>Instructions</dt>
        <dd class="skill-path">
          <code>${item.path}</code>
        </dd>
      </dl>
    </section>`;
  }

  override render(): TemplateResult {
    const page = hostState.get().skills;
    if (page === undefined) return renderLoadingState('Loading skills…');
    const { skills, issues } = page;
    const selected =
      skills.find((item) => item.path === this.selectedKey) ?? skills[0];
    return html`
      <div class="settings-section">
        ${renderStateSettingToggleRow(AGENT_SKILLS_ENABLED_SETTING)}
      </div>
      <settings-catalog
        label="Skills"
        actionLabel="Available"
        .items=${skills.map((item) => this.catalogItem(item))}
        .selectedKey=${this.selectedKey}
        @catalog-select=${(event: CustomEvent<string | null>) => {
          this.selectedKey = event.detail;
        }}
      >
        ${selected ? this.renderDetail(selected) : nothing}
      </settings-catalog>
      ${
        issues.length
          ? html`<wa-details
              appearance="plain"
              class="collapsible-quiet skill-issues"
              ><span slot="summary"
                >${renderToneLine('warning', skillLoadIssuesLabel(issues.length))}</span
              >
              <ul>
                ${issues.map((issue) => html`<li>${issue.message}</li>`)}
              </ul></wa-details
            >`
          : nothing
      }
      <wa-details
        appearance="plain"
        class="collapsible-quiet skill-source-settings"
        summary="Skill sources"
      >
        <div class="skill-sources">
          ${ActiveSkillSourceScopeSchema.literals.map((scope) => this.renderSourceToggle(scope))}
        </div>
      </wa-details>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'skills-tab': SkillsTab;
  }
}
