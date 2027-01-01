/**
 * Settings › Plugins: one row per thing that adds tools or agents, built once
 * by the host (`@texra/controllers/settingsView/pluginRows`). TeXRA's plugins carry
 * their setup and the inline settings their manifest declares (Codex and
 * Claude Code today); installed plugins their actions; MCP servers
 * are listed read-only, edited in the file "Open mcp.json" opens.
 */

import { html, css, nothing, type TemplateResult } from 'lit';
import { customElement, state } from 'lit/decorators.js';

import { ACTION_ICON } from '@ui/copy/actionIcons';
import { askHost } from '@ui/settings/settingsHost';
import type { PluginRow } from '@texra/shared/settingsView/settingsViewMessages';
import {
  PLUGINS_PAGE,
  pluginRowKey,
  pluginRowName,
  pluginRowSummary,
  pluginRowState,
  pluginRowProblem,
} from '@ui/copy/plugins';
import { TexraSignalElement } from '@ui/litBase';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderLoadingState } from '@ui/wa/loadingState';
import { renderToneLine, statusMarkStyles } from '@ui/wa/statusIcons';

import { hostState } from '../settingsState';

import '../components/plugins/PluginCard';
import '../components/shared/SettingsCatalog';
import type { SettingsCatalogItem } from '../components/shared/SettingsCatalog';

@customElement('plugins-tab')
export class PluginsTab extends TexraSignalElement {
  static override styles = [
    TexraSignalElement.styles,
    statusMarkStyles,
    css`
      :host {
        display: block;
      }

      .catalog-footer-actions {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: var(--wa-space-xs);
        margin-block-start: var(--wa-space-xs);
      }

      .plugins-warnings {
        font-size: var(--font-size);
        margin: 0 0 var(--wa-space-xs);
        overflow-wrap: anywhere;
      }
    `,
  ];

  @state() private selectedKey: string | null = null;

  private catalogItems(rows: readonly PluginRow[]): SettingsCatalogItem[] {
    return rows.map((row) => ({
      key: pluginRowKey(row),
      name: pluginRowName(row),
      group: { texra: 'TeXRA', installed: 'Installed', mcp: 'MCP servers' }[
        row.kind
      ],
      searchText: `${row.kind === 'texra' ? row.item.description : pluginRowSummary(row)} ${pluginRowProblem(row) ?? ''}`,
      control: html`<span class="catalog-row-status"
        >${pluginRowState(row)}</span
      >`,
    }));
  }

  override render(): TemplateResult {
    // Absent until the host's first rows arrive.
    const page = hostState.get().plugins;
    if (page === undefined) {
      return html`
        <div class="tab-content-container">
          ${renderLoadingState(PLUGINS_PAGE.loading)}
        </div>
      `;
    }
    const { rows } = page;
    const selected =
      rows.find((row) => pluginRowKey(row) === this.selectedKey) ?? rows[0];
    return html`
      <div class="tab-content-container">
        ${
          page.mcpWarnings.length === 0
            ? nothing
            : html`<p class="plugins-warnings" role="status">
                ${renderToneLine('warning', page.mcpWarnings.join(' '))}
              </p>`
        }
        <settings-catalog
          label="Plugins"
          actionLabel="State"
          .items=${this.catalogItems(rows)}
          .selectedKey=${this.selectedKey}
          @catalog-select=${(event: CustomEvent<string | null>) => {
            this.selectedKey = event.detail;
          }}
        >
          ${renderLabeledActionButton({
            slot: 'actions',
            icon: ACTION_ICON.add,
            text: PLUGINS_PAGE.add,
            kind: 'primary',
            onClick: () => askHost((host) => host.installPlugin()),
          })}
          ${selected ? html`<plugin-card slot="detail" .row=${selected}></plugin-card>` : nothing}
        </settings-catalog>
        <div class="catalog-footer-actions">
          ${renderLabeledActionButton({
            icon: 'file-code',
            text: PLUGINS_PAGE.openMcpConfig,
            kind: 'secondary',
            onClick: () => askHost((host) => host.openMcpConfig()),
          })}
          ${renderLabeledActionButton({
            icon: ACTION_ICON.refresh,
            text: PLUGINS_PAGE.recheck,
            kind: 'secondary',
            onClick: () => askHost((host) => host.recheckToolStatus()),
          })}
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'plugins-tab': PluginsTab;
  }
}
