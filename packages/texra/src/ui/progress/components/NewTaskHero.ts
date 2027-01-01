/**
 * The New-task hero once setup is done: the question and the project. The
 * composer below it is where the user describes the task.
 */

import { css, html, LitElement, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import { commonViewStyles, designTokens } from '@ui/styles';
import {
  detailTextDeclarations,
  pageTitleDeclarations,
} from '@ui/styles/commonViewStyles';
import { truncateDeclarations } from '@ui/styles/controlStyles';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { actionMenu, type ActionMenuItem } from '@ui/wa/actionMenu';

const heroStyles = css`
  .hero {
    display: grid;
    justify-items: var(--hero-align, center);
    gap: var(--wa-space-xs);
    padding: 0 var(--hero-padding-inline, var(--wa-space-xs));
    text-align: var(--hero-text-align, center);
  }

  .hero h1 {
    margin: var(--wa-space-3xs) 0 0;
    ${pageTitleDeclarations}
  }

  .hero p {
    margin: 0;
    max-width: 52ch;
    ${detailTextDeclarations}
    line-height: var(--line-height-normal);
  }
`;

@customElement('new-task-hero')
export class NewTaskHero extends LitElement {
  static override styles = [
    designTokens,
    commonViewStyles,
    heroStyles,
    css`
      :host {
        display: block;
      }
      .hero p {
        min-width: 0;
      }
      wa-button {
        max-width: 100%;
      }
      wa-button::part(label) {
        ${truncateDeclarations}
      }
    `,
  ];

  @property({ attribute: false }) projectName = '';

  @property({ attribute: false }) otherProjects: readonly ActionMenuItem[] = [];

  override render(): TemplateResult {
    const menu = this.otherProjects.length
      ? actionMenu(this.otherProjects)
      : null;
    return html`<section class="hero" aria-labelledby="new-task-hero-title">
      <h1 id="new-task-hero-title">What would you like to do?</h1>
      <p>
        ${
          menu
            ? html`<wa-dropdown
                placement="bottom-start"
                @wa-select=${menu.onSelect}
                >${renderLabeledActionButton({
                  slot: 'trigger',
                  kind: 'ghost',
                  className: 'is-compact',
                  caret: true,
                  text: this.projectName,
                  label: `Switch project: ${this.projectName}`,
                })}${menu.items}</wa-dropdown
              >`
            : this.projectName
        }
      </p>
    </section>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'new-task-hero': NewTaskHero;
  }
}
