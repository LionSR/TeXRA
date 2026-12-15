/** LaTeX settings page, one section at a time: dependencies, compile and
 *  diff, formatting and review, and recommended VS Code settings. */

import { Predicate, Struct } from 'effect';
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import { html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

// Local imports - shared webview
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { postToHost } from '@ui/settings/messageDispatcher';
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
  type ProbedLatexTool,
  SCOOP_INSTALL_COMMAND,
  type InstallAdvice,
} from '@texra/shared/constants/latexToolchain';

// Local imports - shared webview toolkit
import { settingsBannerStyles } from '@ui/styles';
import { PLUGINS_PAGE } from '@ui/copy/plugins';
import { statusGlyph, type StatusLook } from '@ui/copy/runStatus';
import { TexraSignalElement } from '@ui/litBase';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderLoadingState } from '@ui/wa/loadingState';
import { renderSettingsBanner } from '@ui/wa/settingsBanner';
import { renderSettingsSectionHeading } from '@ui/wa/settingsSection';
import {
  renderSetStatusIcon,
  renderStatusBadge,
  statusMarkStyles,
} from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
// Registers <copy-button>, the one Copy every view draws.
import '@ui/wa/CopyButton';

// Local imports - catalog-driven settings rows
import {
  renderStateSettingChoiceRow,
  renderStateSettingToggleRow,
} from '../components/shared/stateSettingRows';
import { hostState } from '../settingsState';
import { latexTabStyles } from './LaTeXTab.styles';
import {
  INLINE_CRITICISM_SETTING,
  LATEX_FORMATTER_SETTING,
} from '@texra/shared/settings/texraSettings';
import {
  LATEXDIFF_CHANGES_ONLY_SETTING,
  LATEXDIFF_MATH_MARKUP_SETTING,
} from '@texra/shared/settings/latexdiffSettings';

/** The Copy action beside an install command, wherever one is shown; the
 *  action that runs it is worded as the Plugins page words its own. */
const COPY_INSTALL_COMMAND = 'Copy install command';

/** What the Dependencies section says of one dependency: the toolchain's
 *  dependencies, and LaTeX Workshop, which installs through a VS Code
 *  command instead. */
interface DependencyInfo {
  readonly key: LatexDependency | 'latexWorkshop';
  readonly installedDesc: string;
  readonly missingDesc: string;
  /** The paths shown when installed, one line each: of the tools a line
   *  names, the first one found. Perl backs latexindent but is never shown
   *  with a path of its own. */
  readonly pathLines?: readonly (readonly ProbedLatexTool[])[];
}

const DEPENDENCIES: DependencyInfo[] = [
  {
    key: 'compiler',
    installedDesc: 'pdflatex/latexmk detected on PATH.',
    missingDesc:
      'A TeX distribution (TeX Live, MacTeX, or MiKTeX) is required to compile LaTeX documents.',
    pathLines: [['pdflatex'], ['latexmk']],
  },
  {
    key: 'latexWorkshop',
    installedDesc: `Provides ${LATEX_WORKSHOP_FEATURES}.`,
    missingDesc: `Required for ${LATEX_WORKSHOP_FEATURES}.`,
  },
  {
    key: 'latexdiff',
    installedDesc: 'Enables visual comparison of LaTeX document revisions.',
    missingDesc:
      'Install via your TeX distribution to enable diff comparisons.',
    pathLines: [['latexdiff']],
  },
  {
    key: 'latexindent',
    installedDesc:
      'Used by agents to clean up formatting after editing your LaTeX source.',
    missingDesc:
      'Without it, agents may produce inconsistent indentation ' +
      'when editing .tex files. Requires Perl.',
    pathLines: [['latexindent']],
  },
  {
    key: 'texcount',
    installedDesc:
      'Enables word, heading, and figure counting in LaTeX documents.',
    missingDesc:
      'Without it, agents cannot count words or structural elements in your .tex files. ' +
      'Part of most TeX Live distributions.',
    pathLines: [['texcount']],
  },
  {
    key: 'image',
    installedDesc:
      'Ghostscript + GraphicsMagick/ImageMagick detected for PDF-to-PNG conversion.',
    missingDesc:
      'Needed to generate PNG previews of compiled PDF pages. ' +
      'Requires Ghostscript and either GraphicsMagick or ImageMagick.',
    pathLines: [['gs'], ['gm', 'magick']],
  },
];

@customElement('latex-tab')
export class LaTeXTab extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    settingsBannerStyles,
    statusMarkStyles,
    latexTabStyles,
  ];

  @property({ attribute: false }) section: SettingsSectionName<'latex'> =
    'dependencies';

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
    postToHost({
      command: SETTINGS_VIEW_COMMANDS.APPLY_LATEX_SETTINGS,
      field,
      reset,
    });
  }

  /** How to install `key` on this machine's platform. */
  private adviceFor(key: LatexDependency): InstallAdvice {
    const { label, installs } = LATEX_DEPENDENCIES[key];
    return installAdvice(label, installs, this.settings.platform);
  }

  private handleRunInTerminal(command: string): void {
    postToHost({
      command: SETTINGS_VIEW_COMMANDS.RUN_INSTALL_COMMAND,
      installCommand: command,
    });
  }

  /** Collect detected tool paths for a dependency. */
  private getDetectedPaths(dep: DependencyInfo): string[] {
    const { paths } = this.settings;
    return (dep.pathLines ?? [])
      .map((tools) =>
        tools.map((tool) => paths[tool]).find(Predicate.isNotNull),
      )
      .filter(Predicate.isNotUndefined);
  }

  private renderDependencyCard(dep: DependencyInfo): TemplateResult {
    const { key } = dep;
    const workshop = key === 'latexWorkshop';
    const installed = workshop
      ? (this.settings.editor?.latexWorkshopInstalled ?? false)
      : this.settings.installed[key];
    const name = workshop ? 'LaTeX Workshop' : LATEX_DEPENDENCIES[key].label;
    const advice = workshop || installed ? null : this.adviceFor(key);
    const guideText = advice?.guide;
    const detectedPaths = installed ? this.getDetectedPaths(dep) : [];
    const look: StatusLook = { tone: installed ? 'success' : 'danger' };
    const installCmd = offeredInstallCommand(
      advice,
      this.settings.platformManagerInstalled,
    );

    let actionSlot: TemplateResult | typeof nothing;
    if (installed) {
      actionSlot = nothing;
    } else if (workshop) {
      actionSlot = renderLabeledActionButton({
        icon: 'cloud-arrow-down',
        text: 'Install',
        kind: 'secondary',
        onClick: () =>
          postToHost({
            command: SETTINGS_VIEW_COMMANDS.INSTALL_EXTENSION,
            extensionId: LATEX_WORKSHOP_EXT_ID,
          }),
      });
    } else {
      actionSlot = renderStatusBadge({
        label: 'Not found',
        className: 'setting-badge',
      });
    }

    return html`
      <div class="dependency-card">
        <div class="dependency-row">
          ${waIcon(statusGlyph(look), {
            className: `dependency-icon status-mark tone-${look.tone}`,
          })}
          <div class="dependency-info">
            <div class="dependency-name">${name}</div>
            <div class="dependency-description">
              ${installed ? dep.installedDesc : dep.missingDesc}
            </div>
            ${detectedPaths.map(
              (p) =>
                html`<div class="dependency-path">
                  <bdi dir="auto">${p}</bdi>
                </div>`,
            )}
          </div>
          ${actionSlot}
        </div>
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
          guideText
            ? html`
                <wa-details
                  class="collapsible-quiet dependency-guide-details"
                  summary="Setup guide"
                >
                  <div class="dependency-guide">${guideText}</div>
                </wa-details>
              `
            : nothing
        }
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

    // macOS without Homebrew — installing it unlocks every brew command
    if (wanted === 'brew') {
      return this.renderPmHint(
        'Homebrew not detected',
        'Most dependencies below can be installed with a single brew install command. Install Homebrew first to enable quick-install buttons.',
        HOMEBREW_INSTALL_COMMAND,
        'Homebrew',
      );
    }

    // Windows without Scoop — installing it unlocks scoop commands
    if (wanted === 'scoop') {
      return this.renderPmHint(
        'Scoop not detected',
        'Some dependencies below can be installed with a single scoop install command. Install Scoop first to enable quick-install buttons.',
        SCOOP_INSTALL_COMMAND,
        'Scoop',
      );
    }

    return nothing;
  }

  /** Copy an install command, or run it in a terminal. The run button's
   *  hint is the command it runs, as a plugin's install button's is. */
  private renderInstallActions(command: string, id: string): TemplateResult {
    return html`
      <copy-button
        .text=${command}
        .label=${COPY_INSTALL_COMMAND}
      ></copy-button>
      ${renderLabeledActionButton({
        icon: ACTION_ICON.runInTerminal,
        text: PLUGINS_PAGE.installInTerminal,
        kind: 'secondary',
        id,
        tooltip: command,
        onClick: () => this.handleRunInTerminal(command),
      })}
    `;
  }

  /** Render a package-manager prerequisite hint banner. */
  private renderPmHint(
    title: string,
    description: string,
    installCommand: string,
    pmName: string,
  ): TemplateResult {
    return renderSettingsBanner({
      id: `latex-${pmName.toLowerCase()}-prerequisite-banner`,
      className: 'prerequisite-hint',
      variant: 'brand',
      title,
      description,
      actions: html`
        <code class="install-command-text" dir="ltr">${installCommand}</code>
        ${this.renderInstallActions(
          installCommand,
          `latex-install-${pmName.toLowerCase()}`,
        )}
      `,
    });
  }

  private renderDependencies(): TemplateResult {
    // LaTeX Workshop is an editor extension: shown where there is an editor.
    const dependencies = this.settings.editor
      ? DEPENDENCIES
      : DEPENDENCIES.filter((dep) => dep.key !== 'latexWorkshop');

    return html`
      <div class="settings-section">
        ${renderSettingsSectionHeading({
          title: 'Dependencies',
          description:
            'TeXRA checks the local tools used for compilation, diffs, formatting, and document analysis.',
          icon: 'box',
        })}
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
          <div class="setting-config-key">${info.key}</div>
          <div class="setting-value">${value}</div>
          <span class="settings-row-help">${info.description}</span>
        </div>
        <div class="settings-row-control">
          ${renderSetStatusIcon({
            status: isSet ? 'set' : 'not-set',
            success: 'set',
            title: 'Set',
            fallbacks: { 'not-set': 'Not set' },
          })}
          ${
            isSet
              ? renderLabeledActionButton({
                  icon: ACTION_ICON.reset,
                  text: 'Reset',
                  kind: 'secondary',
                  id: `latex-setting-reset-${field}`,
                  tooltip: 'Reset this setting to default',
                  onClick: () => this.handleApply(field, true),
                })
              : renderLabeledActionButton({
                  icon: 'check',
                  text: 'Apply',
                  kind: 'secondary',
                  id: `latex-setting-apply-${field}`,
                  tooltip: 'Apply this setting',
                  onClick: () => this.handleApply(field),
                })
          }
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
      compile: () => this.renderCompileDiffSettings(),
      formatting: () => this.renderFormattingSettings(),
      vscode: () =>
        this.settings.editor
          ? this.renderRecommendedSettings(this.settings.editor.recommended)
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
          description:
            'Keep generated files out of the VS Code sidebar and reduce noise during agent runs.',
          icon: 'gear',
          actions: Object.values(recommended).every(Boolean)
            ? nothing
            : renderLabeledActionButton({
                icon: 'check-double',
                text: 'Apply all',
                kind: 'secondary',
                id: 'latex-settings-apply-all',
                tooltip: 'Apply all recommended settings',
                onClick: () => this.handleApply(),
              }),
        })}
        ${Struct.keys(LATEX_RECOMMENDED_SETTINGS).map((field) =>
          this.renderSettingCard(field, recommended[field]),
        )}
      </div>
    `;
  }

  private renderCompileDiffSettings(): TemplateResult {
    return html`
      <div class="settings-section">
        ${renderSettingsSectionHeading({
          title: 'Edit previews',
          description:
            'How the latexdiff preview of a LaTeX edit awaiting approval is drawn.',
          icon: 'bolt',
        })}
        ${renderStateSettingToggleRow(LATEXDIFF_CHANGES_ONLY_SETTING)}
        ${renderStateSettingChoiceRow(LATEXDIFF_MATH_MARKUP_SETTING)}
      </div>
    `;
  }

  private renderFormattingSettings(): TemplateResult {
    return html`
      <div class="settings-section">
        ${renderSettingsSectionHeading({
          title: 'Formatting and review',
          icon: 'wand-magic-sparkles',
        })}
        ${renderStateSettingChoiceRow(LATEX_FORMATTER_SETTING)}
        ${
          // Inline criticism is an editor's diagnostics: shown where there is
          // an editor.
          this.settings.editor
            ? renderStateSettingToggleRow(INLINE_CRITICISM_SETTING)
            : nothing
        }
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'latex-tab': LaTeXTab;
  }
}
