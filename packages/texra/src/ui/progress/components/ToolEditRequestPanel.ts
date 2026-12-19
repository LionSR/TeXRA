/** Tool edit request card: "Edit `paper.tex`", its diff meta, Open diff. */

// Third-party imports
import { html, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';

// Side-effect imports - register WA components used by this template
import '@awesome.me/webawesome/dist/components/dropdown/dropdown.js';
import '@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js';

// Local imports - shared styles
import { isLatexFile } from '@texra/shared/latexFileTypes';
import { buildLineChangeStats } from '@ui/progress/formatters/htmlBuilders';
import { REQUEST_ASK } from '@ui/copy/requestCards';
import { OPEN_DIFF } from '@ui/copy/toolEditPreview';

// Local imports - shared helpers
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { actionMenu } from '@ui/wa/actionMenu';

// Local imports - base class
import { BaseRequestPanel } from './BaseRequestPanel';

// Local imports - styles
import { lineChangeStatsStyles } from '@ui/styles/surfaceStyles';

@customElement('tool-edit-request-panel')
export class ToolEditRequestPanel extends BaseRequestPanel<'toolEdit'> {
  static override styles = [BaseRequestPanel.styles, lineChangeStatsStyles];

  protected override renderAsk(): TemplateResult {
    const { relativePath, path } = this.permission.data;
    // prettier-ignore
    return html`${REQUEST_ASK.edit} <code dir="ltr">${relativePath || path}</code>`;
  }

  protected override handleExtraKey(key: string): boolean {
    if (key === 'd') {
      this.handleDiffAction();
      return true;
    }
    return false;
  }

  override render(): TemplateResult {
    return this.renderCard(
      html`<div class="request-card__meta">${this.renderDiffMeta()}</div>`,
      this.renderDiffActions(),
    );
  }

  // ===========================================================================
  // Diff-specific rendering
  // ===========================================================================

  /**
   * Open diff, and for a LaTeX file a labeled "Preview PDF" menu: the
   * proposed version compiled, or a LaTeXdiff with the changes marked.
   */
  private renderDiffActions(): TemplateResult {
    const openDiff = renderLabeledActionButton({
      id: 'tool-edit-diff-button',
      icon: 'code-compare',
      text: OPEN_DIFF,
      shortcut: 'd',
      action: 'openDiff',
      onClick: this.handleDiffAction,
    });
    if (!isLatexFile(this.permission.data.path)) return openDiff;

    const menu = actionMenu([
      {
        label: 'Proposed version',
        activate: () => this.emitAction({ action: 'previewProposed' }),
      },
      {
        label: 'With changes marked (latexdiff)',
        activate: () => this.emitAction({ action: 'showLatexdiff' }),
      },
    ]);
    return html`
      ${openDiff}
      <wa-dropdown
        class="diff-dropdown-menu"
        placement="bottom-start"
        @wa-select=${menu.onSelect}
      >
        ${renderLabeledActionButton({
          icon: 'file-pdf',
          text: 'Preview PDF',
          slot: 'trigger',
          action: 'previewMenu',
          caret: true,
        })}
        ${menu.items}
      </wa-dropdown>
    `;
  }

  private renderDiffMeta(): TemplateResult {
    return buildLineChangeStats(this.permission.data.lineChanges);
  }

  // ===========================================================================
  // Diff menu handlers
  // ===========================================================================

  // Every host answers `openDiff` with its own diff surface: the extension
  // opens a VS Code diff tab (VscodeToolEditApprovalHost), the desktop posts
  // `desktop:showDiff` to its Review workbench (desktopDiffHost).
  private handleDiffAction = (): void => {
    this.emitAction({ action: 'openDiff' });
  };
}

declare global {
  interface HTMLElementTagNameMap {
    'tool-edit-request-panel': ToolEditRequestPanel;
  }
}
