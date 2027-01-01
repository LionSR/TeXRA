/** Main container for the unified settings view. */

import { Array as Arr } from 'effect';
import { html, nothing, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/scroller/scroller.js';

// Local imports - shared schemas and constants
import { APPROVAL_POLICY_SETTING } from '@texra-ai/worldline/schemas';
import { TELEMETRY_ENABLED_SETTING } from '@texra/shared/settings/texraSettings';
import type {
  SettingsSectionName,
  SettingsTabPanelName,
  SettingsTarget,
} from '@texra/shared/settingsView/settingsTarget';
import type { SettingsClientEnvelope } from '@texra/shared/settingsView/settingsViewMessages';
import { TexraSignalElement } from '@ui/litBase';
import { listMoveOfKey, nextListIndex } from '@ui/wa/listInteraction';
import { waIcon } from '@ui/wa/webAwesomeIcons';

// Local imports - settings view
import {
  renderStateSettingChoiceRow,
  renderStateSettingToggleRow,
} from './components/shared/stateSettingRows';
import { SETTINGS_NAV_ENTRIES, type SettingsNavEntry } from './settingsNav';
import { settingsViewStyles } from './styles';

// Side-effect: register tab components
import './tabs/MemoryTab';
import './tabs/SubscriptionsTab';
import './tabs/ModelsTab';
import './tabs/AgentsTab';
import './tabs/PluginsTab';
import './tabs/SkillsTab';
import './tabs/GitTab';
import './tabs/LaTeXTab';

// Local imports - the host's client and what it last said
import { connectSettings, type SettingsConnection } from './settingsHost';
import {
  hostState,
  selectedPanel,
  selectedSections,
  selectSettingsPage,
  selectSettingsTarget,
} from './settingsState';

/** A section that holds one setting. */
const oneRowSection = (row: TemplateResult): TemplateResult => html`
  <div class="tab-content-container">
    <div class="settings-section">${row}</div>
  </div>
`;

@customElement('settings-app')
export class SettingsApp extends TexraSignalElement {
  static override styles = [TexraSignalElement.styles, settingsViewStyles];

  private connection?: SettingsConnection;

  /** Connect the mounted view to its host's settings channel. */
  connect(post: (message: SettingsClientEnvelope) => void): void {
    this.connection = connectSettings(post);
  }

  /** One message from the host's settings channel. */
  receive(raw: unknown): void {
    this.connection?.receive(raw);
  }

  /** Show the page a link of the surrounding shell names. */
  show(target: SettingsTarget): void {
    selectSettingsTarget(target);
  }

  /** True when the Electron desktop renderer mounted this webview. */
  private get isDesktopHost(): boolean {
    return this.hasAttribute('data-desktop-view');
  }

  override disconnectedCallback(): void {
    this.connection?.disconnect();
    super.disconnectedCallback();
  }

  private selectSettingsEntry(
    entry: SettingsNavEntry,
    section?: SettingsSectionName,
  ): void {
    selectSettingsPage(entry.panel, section);
    requestAnimationFrame(() => {
      const panel =
        this.shadowRoot?.querySelector<HTMLElement>('.settings-panel');
      if (panel) panel.scrollTop = 0;
    });
  }

  /**
   * Horizontal tabs use Left/Right; the desktop's vertical navigation uses
   * Up/Down. Home/End jump to the ends, and moving selects the tab.
   */
  private async handleTablistKeydown(event: KeyboardEvent): Promise<void> {
    const tablist = event.currentTarget;
    const { target } = event;
    if (!(tablist instanceof HTMLElement) || !(target instanceof HTMLElement))
      return;
    const tabs = [...tablist.querySelectorAll<HTMLElement>('[role="tab"]')];
    const current = tabs.indexOf(target);
    if (current < 0) return;
    const move = listMoveOfKey(
      event.key,
      tablist.getAttribute('aria-orientation') === 'vertical'
        ? 'vertical'
        : 'horizontal',
    );
    if (move === undefined) return;
    const next = Arr.getUnsafe(tabs, nextListIndex(move, current, tabs.length));
    event.preventDefault();
    next.click();
    await this.updateComplete;
    next.focus();
    next.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  /**
   * The pages and sections this host shows: the recommended editor settings
   * where the host has an editor. Project selection, Slack, updates and appearance
   * are supplied by the desktop shell.
   */
  private navEntries(): readonly SettingsNavEntry[] {
    const desktop = this.isDesktopHost;
    const editor = hostState.get().latex?.editor != null;
    return SETTINGS_NAV_ENTRIES.filter(
      ({ panel }) => desktop || (panel !== 'projects' && panel !== 'slack'),
    ).map((entry) => ({
      ...entry,
      sections: entry.sections.filter(
        ({ section }) =>
          (section !== 'vscode' || editor) &&
          (desktop || (section !== 'appearance' && section !== 'updates')),
      ),
    }));
  }

  private renderSettingsNavigation(
    entries: readonly SettingsNavEntry[],
    activeEntry: SettingsNavEntry,
  ): TemplateResult {
    const orientation = this.isDesktopHost ? 'vertical' : 'horizontal';
    return html`
      <nav class="settings-navigation" aria-label="Settings">
        <wa-scroller orientation=${orientation} without-scrollbar>
          <div
            class="settings-page-nav"
            role="tablist"
            aria-orientation=${orientation}
            aria-label="Settings pages"
            @keydown=${this.handleTablistKeydown}
          >
            ${entries.map((entry, index) => {
              const active = entry === activeEntry;
              return html`
                ${
                  this.isDesktopHost &&
                  entry.group !== entries[index - 1]?.group
                    ? html`<span
                        class="settings-nav-group-label"
                        role="presentation"
                        aria-hidden="true"
                        >${entry.group}</span
                      >`
                    : nothing
                }
                <wa-button
                  class="settings-page-button"
                  appearance="plain"
                  size="s"
                  role="tab"
                  aria-label=${entry.label}
                  aria-selected=${String(active)}
                  aria-controls="settings-panel"
                  tabindex=${active ? '0' : '-1'}
                  data-active=${String(active)}
                  data-panel=${entry.panel}
                  @click=${() => this.selectSettingsEntry(entry)}
                >
                  ${waIcon(entry.icon, {
                    className: 'settings-tab-icon',
                    slot: 'start',
                  })}
                  <span>${entry.label}</span>
                </wa-button>
              `;
            })}
          </div>
        </wa-scroller>
      </nav>
    `;
  }

  private renderSectionNavigation(
    entry: SettingsNavEntry,
    activeSection: SettingsSectionName | undefined,
  ): TemplateResult | typeof nothing {
    if (entry.sections.length < 2) return nothing;
    return html`
      <div
        class="settings-section-nav"
        role="tablist"
        aria-orientation="horizontal"
        aria-label=${`${entry.label} sections`}
        @keydown=${this.handleTablistKeydown}
      >
        ${entry.sections.map(({ section, label }) => {
          const active = section === activeSection;
          return html`<wa-button
            class="settings-section-button"
            appearance="plain"
            size="s"
            role="tab"
            aria-selected=${String(active)}
            aria-controls="settings-panel-content"
            tabindex=${active ? '0' : '-1'}
            data-active=${String(active)}
            data-section=${section}
            @click=${() => this.selectSettingsEntry(entry, section)}
            >${label}</wa-button
          >`;
        })}
      </div>
    `;
  }

  private renderActivePanel(
    activePanel: SettingsTabPanelName,
    section: SettingsSectionName | undefined,
    desktopHost: boolean,
  ): TemplateResult {
    switch (activePanel) {
      case 'projects':
        return html`<slot name="projects"></slot>`;
      case 'models':
        return html`
          <models-tab .section=${section}>
            <subscriptions-tab slot="subscriptions"></subscriptions-tab>
          </models-tab>
        `;
      case 'agents':
        return html`
          <agents-tab .section=${section}>
            <skills-tab slot="skills"></skills-tab>
          </agents-tab>
        `;
      case 'plugins':
        return html`<plugins-tab></plugins-tab>`;
      case 'slack':
        return html`<slot name="slack"></slot>`;
      case 'latex':
        return html` <latex-tab .section=${section}></latex-tab> `;
      case 'memory':
        return html`<memory-tab></memory-tab>`;
      case 'general':
        if (desktopHost && section === 'appearance')
          return html`<slot name="appearance"></slot>`;
        if (desktopHost && section === 'updates')
          return html`<slot name="updates"></slot>`;
        if (section === 'approval')
          return oneRowSection(
            renderStateSettingChoiceRow(APPROVAL_POLICY_SETTING),
          );
        return section === 'git'
          ? html`<git-tab></git-tab>`
          : html`${oneRowSection(renderStateSettingToggleRow(TELEMETRY_ENABLED_SETTING))}<slot
                name="privacy"
              ></slot>`;
      default:
        // A panel in `SETTINGS_TAB_ORDER` with no case above does not compile.
        return activePanel satisfies never;
    }
  }

  override render(): TemplateResult {
    const desktopHost = this.isDesktopHost;
    const entries = this.navEntries();
    const activeEntry =
      entries.find((entry) => entry.panel === selectedPanel.get()) ??
      Arr.getUnsafe(entries, 0);
    const activePanel = activeEntry.panel;
    const remembered = selectedSections.get()[activePanel];
    const activeSection = (
      activeEntry.sections.find(({ section }) => section === remembered) ??
      activeEntry.sections[0]
    )?.section;

    return html`
      <div class="settings-container">
        ${this.renderSettingsNavigation(entries, activeEntry)}
        <section
          id="settings-panel"
          class="settings-panel"
          role="tabpanel"
          aria-label=${activeEntry.label}
        >
          <header class="settings-page-header tab-content-container">
            <h1>${activeEntry.label}</h1>
          </header>
          ${this.renderSectionNavigation(activeEntry, activeSection)}
          <div id="settings-panel-content">
            ${this.renderActivePanel(activePanel, activeSection, desktopHost)}
          </div>
        </section>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'settings-app': SettingsApp;
  }
}
