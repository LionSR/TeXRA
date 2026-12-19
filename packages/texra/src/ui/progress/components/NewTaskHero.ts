/**
 * The New-task hero once setup is done: the question and the project. The
 * composer below it is where the user describes the task.
 */

import { css, html, LitElement, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import { commonViewStyles, designTokens } from '@ui/styles';
import { pageTitleDeclarations } from '@ui/styles/commonViewStyles';
import { truncateDeclarations } from '@ui/styles/controlStyles';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { actionMenu, type ActionMenuItem } from '@ui/wa/actionMenu';

/** The hero card's layout, shared with the setup hero `<progress-app>`
 *  renders itself. */
export const heroStyles = css`
  .hero {
    display: grid;
    justify-items: var(--hero-align, center);
    gap: var(--wa-space-xs);
    padding: 0 var(--hero-padding-inline, var(--wa-space-xs));
    text-align: var(--hero-text-align, center);
  }

  .hero-mark {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    color: var(--wa-color-brand-on-quiet);
    font-size: var(--font-size-h1);
  }

  .hero h1 {
    margin: var(--wa-space-3xs) 0 0;
    ${pageTitleDeclarations}
    font-size: var(--hero-heading-size, var(--font-size-h1));
  }

  .hero p {
    margin: 0;
    max-width: 52ch;
    font-size: var(--font-size);
    line-height: var(--line-height-normal);
    color: var(--color-text-secondary);
    text-wrap: pretty;
  }

  .hero-actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: var(--wa-space-2xs);
    margin-top: var(--wa-space-2xs);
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
        Work with TeXRA on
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
        }.
      </p>
    </section>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'new-task-hero': NewTaskHero;
  }
}
