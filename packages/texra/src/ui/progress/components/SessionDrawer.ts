/**
 * The task list slots into the editor's left column or the Tasks drawer.
 * Only the surrounding controls change when the editor resizes. An editor
 * with no list on screen leaves the slot out.
 */

// Third-party imports
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, query } from 'lit/decorators.js';

import '@awesome.me/webawesome/dist/components/drawer/drawer.js';
import type WaDrawer from '@awesome.me/webawesome/dist/components/drawer/drawer.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

// Local imports
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { TexraElement } from '@ui/litBase';
import { truncateDeclarations } from '@ui/styles/controlStyles';
import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { windowAction } from '../windowAction';

@customElement('session-drawer')
export class SessionDrawer extends TexraElement {
  static override styles = [
    TexraElement.styles,
    css`
      :host {
        display: contents;
      }

      wa-drawer {
        --spacing: 0;
        --size: 320px;
      }

      .dock {
        display: flex;
        flex-direction: column;
        flex: 0 0 var(--task-dock-width);
        min-height: 0;
        border-inline-end: var(--border-thin) solid var(--color-border);
        background: var(--color-bg-secondary);
      }

      .dock ::slotted(run-tabs) {
        padding: var(--wa-space-3xs) var(--wa-space-2xs);
      }

      wa-drawer::part(body) {
        display: flex;
        flex-direction: column;
        min-height: 0;
        overflow: hidden;
      }

      .overlay-header {
        display: flex;
        align-items: center;
        gap: var(--wa-space-3xs);
        flex: 0 0 auto;
        min-height: var(--height-header);
        padding: 0 var(--wa-space-2xs) 0 var(--wa-space-xs);
        border-bottom: var(--border-thin) solid var(--wa-color-surface-border);
      }

      .overlay-title {
        flex: 1 1 auto;
        font-weight: var(--font-weight-semibold);
        min-width: 0;
        ${truncateDeclarations}
      }

      wa-drawer ::slotted(run-tabs) {
        box-sizing: border-box;
        padding: var(--wa-space-3xs);
      }

      .drawer-footer {
        flex: 0 0 auto;
        border-top: var(--border-thin) solid var(--wa-color-surface-border);
      }
    `,
  ];

  @property({ attribute: false }) project!: string;
  @property({ attribute: false }) layout?: 'dock' | 'drawer';
  /** The desktop renders no drawer. */
  @property() placement: 'sidebar' | 'editor' = 'sidebar';

  @query('wa-drawer') private drawer!: WaDrawer;

  /** Every way out (the button, Escape, a click outside) runs the drawer's
   *  close; the surface forgets it once that has finished. */
  private handleAfterHide = (event: Event): void => {
    if (event.target !== event.currentTarget) return;
    this.dispatchEvent(
      SessionUiEvents.surface({ kind: 'drawer', open: false }),
    );
  };

  override render(): TemplateResult | typeof nothing {
    if (!this.layout) return nothing;
    if (this.layout === 'dock')
      return html`<aside class="dock" aria-label="Tasks"><slot></slot></aside>`;
    const item = windowAction(this.placement, this);
    return html`
      <wa-drawer
        open
        label="Tasks"
        placement="start"
        without-header
        light-dismiss
        @wa-after-hide=${this.handleAfterHide}
      >
        <div class="overlay-header">
          <span class="overlay-title" tabindex="-1" autofocus
            >${this.project}</span
          >
          ${renderIconActionButton({
            id: 'drawer-close',
            icon: ACTION_ICON.dismiss,
            label: 'Close',
            onClick: () => {
              this.drawer.open = false;
            },
          })}
        </div>
        <slot></slot>
        <div class="drawer-footer">
          ${renderLabeledActionButton({
            icon: item.icon,
            text: item.label,
            kind: 'ghost',
            className: 'is-row',
            onClick: item.activate,
          })}
        </div>
      </wa-drawer>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'session-drawer': SessionDrawer;
  }
}
