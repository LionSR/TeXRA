/** LaTeX settings page, one section at a time: dependencies, compile and
 *  diff, and the editor's settings (recommended VS Code settings, review). */

import { Struct } from 'effect';
import '@awesome.me/webawesome/dist/components/details/details.js';
import { html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

// Local imports - shared webview
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { askHost } from '@ui/settings/settingsHost';
import {
  type LatexSettingsStatus,
  DEFAULT_LATEX_SETTINGS_STATUS,
} from '@texra/shared/settingsView/settingsViewMessages';
import type { SettingsSectionName } from '@texra/shared/settingsView/settingsTarget';

// Local imports - LaTeX toolchain (dependencies and their install advice)
import {
  HOMEBREW_INSTALL_COMMAND,
  installAdvice,
  LATEX_DEPENDENCIES,
  LATEX_RECOMMENDED_SETTINGS,
  LATEX_WORKSHOP_EXT_ID,
  LATEX_WORKSHOP_FEATURES,
  offeredInstallCommand,
  PLATFORM_PACKAGE_MANAGER,
  type LatexDependency,
  type LatexRecommendedSettingField,
  SCOOP_INSTALL_COMMAND,
} from '@texra/shared/constants/latexToolchain';

// Local imports - shared webview toolkit
import { PLUGINS_PAGE } from '@ui/copy/plugins';
import { statusGlyph, type StatusLook } from '@ui/copy/runStatus';
import { TexraSignalElement } from '@ui/litBase';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderLoadingState } from '@ui/wa/loadingState';
import { renderNotice } from '@ui/wa/notice';
import { renderSettingsSectionHeading } from '@ui/wa/settingsSection';
import { renderSetStatusIcon, statusMarkStyles } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
// Registers <copy-button>, the one Copy every view draws.
import '@ui/wa/CopyButton';

// Local imports - catalog-driven settings rows
import { renderStateSettingToggleRow } from '../components/shared/stateSettingRows';
import { hostState } from '../settingsState';
import { latexTabStyles } from './LaTeXTab.styles';
import { INLINE_CRITICISM_SETTING } from '@texra/shared/settings/texraSettings';

/** What the Dependencies section says of one dependency: the toolchain's
 *  dependencies, and LaTeX Workshop, which installs through a VS Code
 *  command instead. */
const DEPENDENCIES: readonly {
  readonly key: LatexDependency | 'latexWorkshop';
  readonly missingDesc: string;
}[] = [
  {
    key: 'compiler',
    missingDesc: 'TeX Live, MacTeX or MiKTeX. Needed to compile.',
  },
  {
    key: 'latexWorkshop',
    missingDesc: `Required for ${LATEX_WORKSHOP_FEATURES}.`,
  },
  {
    key: 'latexdiff',
    missingDesc: 'Comes with most TeX distributions. Needed for diffs.',
  },
  {
    key: 'image',
    missingDesc:
      'Ghostscript with GraphicsMagick or ImageMagick. Needed for page previews.',
  },
];

@customElement('latex-tab')
export class LaTeXTab extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    statusMarkStyles,
    latexTabStyles,
  ];

  @property({ attribute: false }) section!: SettingsSectionName<'latex'>;

  /** The host's LaTeX status, or the defaults until it arrives. */
  private get settings(): LatexSettingsStatus {
    return hostState.get().latex ?? DEFAULT_LATEX_SETTINGS_STATUS;
  }

  private get loaded(): boolean {
    return hostState.get().latex !== undefined;
  }

  private handleApply(
    field?: LatexRecommendedSettingField,
    reset = false,
  ): void {
    askHost((host) => host.applyLatexSettings({ field, reset }));
  }

  private renderDependencyCard({
    key,
    missingDesc,
  }: (typeof DEPENDENCIES)[number]): TemplateResult {
    const workshop = key === 'latexWorkshop';
    const { installed, paths } = workshop
      ? {
          installed: this.settings.editor?.latexWorkshopInstalled ?? false,
          paths: [],
        }
      : this.settings.dependencies[key];
    const name = workshop ? 'LaTeX Workshop' : LATEX_DEPENDENCIES[key].label;
    const advice =
      workshop || installed
        ? null
        : installAdvice(
            name,
            LATEX_DEPENDENCIES[key].installs,
            this.settings.platform,
          );
    const look: StatusLook = { tone: installed ? 'success' : 'danger' };
    const installCmd = offeredInstallCommand(
      advice,
      this.settings.platformManagerInstalled,
    );

    // A missing tool's red mark and description say it is missing; only
    // the editor extension has an install action here.
    const actionSlot =
      workshop && !installed
        ? renderLabeledActionButton({
            icon: ACTION_ICON.install,
            text: PLUGINS_PAGE.installExtension,
            kind: 'secondary',
            onClick: () =>
              askHost((host) =>
                host.installExtension({ extensionId: LATEX_WORKSHOP_EXT_ID }),
              ),
          })
        : nothing;

    return html`
      <div class="dependency-card">
        <div class="dependency-row">
          ${waIcon(statusGlyph(look), {
            className: `dependency-icon status-mark tone-${look.tone}`,
          })}
          <div class="dependency-info">
            <div class="dependency-name">${name}</div>
            ${
              installed
                ? nothing
                : html`<div class="dependency-description">${missingDesc}</div>`
            }
            ${paths.map(
              (p) =>
                html`<div class="dependency-path">
                  <bdi dir="auto">${p}</bdi>
                </div>`,
            )}
            ${
              installCmd
                ? html`
                    <div class="dependency-install-actions">
                      ${this.renderInstallActions(installCmd, `latex-install-${key}`)}
                    </div>
                  `
                : nothing
            }
            ${
              advice?.guide
                ? html`
                    <wa-details
                      appearance="plain"
                      class="collapsible-quiet dependency-guide-details"
                      summary=${PLUGINS_PAGE.setUp(name)}
                    >
                      <div class="dependency-guide">${advice.guide}</div>
                    </wa-details>
                  `
                : nothing
            }
          </div>
          ${actionSlot}
        </div>
      </div>
    `;
  }

  /**
   * Show a hint when the platform has a recommended package manager
   * that isn't installed yet (e.g. Homebrew on macOS, Scoop on Windows).
   */
  private renderPrerequisiteHint(): TemplateResult | typeof nothing {
    if (this.settings.platformManagerInstalled) return nothing;
    const wanted = PLATFORM_PACKAGE_MANAGER[this.settings.platform];
    if (wanted !== 'brew' && wanted !== 'scoop') return nothing;
    const [pmName, installCommand] =
      wanted === 'brew'
        ? ['Homebrew', HOMEBREW_INSTALL_COMMAND]
        : ['Scoop', SCOOP_INSTALL_COMMAND];
    return renderNotice({
      tone: 'neutral',
      glyph: 'circle-info',
      body: html`
        <div class="dependency-name">${pmName} not detected</div>
        <div class="dependency-description">
          Install it first for one-click installs below.
        </div>
        <code class="install-command-text" dir="ltr">${installCommand}</code>
      `,
      actions: this.renderInstallActions(
        installCommand,
        `latex-install-${pmName.toLowerCase()}`,
      ),
    });
  }

  /** Copy an install command, or run it in a terminal. The run button's
   *  hint is the command it runs, as a plugin's install button's is. */
  private renderInstallActions(command: string, id: string): TemplateResult {
    return html`
      ${renderLabeledActionButton({
        icon: ACTION_ICON.runInTerminal,
        text: PLUGINS_PAGE.installInTerminal,
        kind: 'secondary',
        id,
        tooltip: command,
        onClick: () =>
          askHost((host) =>
            host.runInstallCommand({ installCommand: command }),
          ),
      })}
      <copy-button
        .text=${command}
        .label=${'Copy install command'}
      ></copy-button>
    `;
  }

  private renderDependencies(): TemplateResult {
    // LaTeX Workshop is an editor extension: shown where there is an editor.
    const dependencies = this.settings.editor
      ? DEPENDENCIES
      : DEPENDENCIES.filter((dep) => dep.key !== 'latexWorkshop');

    return html`
      <div class="settings-section">
        ${this.renderPrerequisiteHint()}
        ${dependencies.map((dep) => this.renderDependencyCard(dep))}
      </div>
    `;
  }

  private renderSettingCard(
    field: LatexRecommendedSettingField,
    isSet: boolean,
  ): TemplateResult {
    const info = LATEX_RECOMMENDED_SETTINGS[field];
    // HTML collapses the indent newlines: an object reads `{ "key": value }`.
    const value =
      info.kind === 'scalar' ? info.value : JSON.stringify(info.value, null, 1);
    return html`
      <div class="settings-row">
        <div class="settings-row-text">
          <span class="settings-row-label">${info.name}</span>
          <span class="settings-row-help">${info.description}</span>
          <div class="setting-config">${info.key}: ${value}</div>
        </div>
        <div class="settings-row-control">
          ${renderSetStatusIcon(isSet, isSet ? 'Set' : 'Not set')}
          ${renderLabeledActionButton({
            icon: isSet ? ACTION_ICON.reset : 'check',
            text: isSet ? 'Reset' : 'Apply',
            kind: 'secondary',
            onClick: () => this.handleApply(field, isSet),
          })}
        </div>
      </div>
    `;
  }

  override render(): TemplateResult {
    if (!this.loaded) {
      return html`
        <div class="tab-content-container">
          ${renderLoadingState('Loading LaTeX settings…')}
        </div>
      `;
    }

    const sections = {
      dependencies: () => this.renderDependencies(),
      vscode: () =>
        this.settings.editor
          ? html`${this.renderRecommendedSettings(
              this.settings.editor.recommended,
            )}${this.renderReviewSettings()}`
          : nothing,
    };
    return html`
      <div class="tab-content-container">${sections[this.section]()}</div>
    `;
  }

  private renderRecommendedSettings(
    recommended: Readonly<Record<LatexRecommendedSettingField, boolean>>,
  ): TemplateResult {
    return html`
      <div class="settings-section">
        ${renderSettingsSectionHeading({
          title: 'Recommended VS Code settings',
          actions: Object.values(recommended).every(Boolean)
            ? nothing
            : renderLabeledActionButton({
                icon: 'check-double',
                text: 'Apply all',
                kind: 'secondary',
                onClick: () => this.handleApply(),
              }),
        })}
        ${Struct.keys(LATEX_RECOMMENDED_SETTINGS).map((field) =>
          this.renderSettingCard(field, recommended[field]),
        )}
      </div>
    `;
  }

  /** Inline criticism is an editor's diagnostics, so it sits with the
   *  editor's own settings. */
  private renderReviewSettings(): TemplateResult {
    return html`
      <div class="settings-section">
        ${renderStateSettingToggleRow(INLINE_CRITICISM_SETTING)}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'latex-tab': LaTeXTab;
  }
}
