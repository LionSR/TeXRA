import { html, css, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';

import { SessionUiEvents } from '@ui/progress/uiEvents';
import { TexraElement } from '@ui/litBase';

import {
  renderBand,
  renderProjectStarter,
  welcomeBandStyles,
} from './welcomeBands';

/** Under the New-task hero while the folder has no LaTeX files: the ways to
 *  get a paper in, as the welcome page's Projects band lists them during a
 *  first run. Setup and the walkthrough have their own homes (the welcome
 *  page, the command palette). */
@customElement('project-starter')
export class ProjectStarter extends TexraElement {
  static override styles = [
    TexraElement.styles,
    welcomeBandStyles,
    css`
      :host {
        display: block;
        min-width: 0;
      }
    `,
  ];

  override render(): TemplateResult {
    return html`<div class="bands">
      ${renderBand({
        id: 'project-starter',
        name: 'Projects',
        rows: renderProjectStarter({
          start: (action) =>
            this.dispatchEvent(
              SessionUiEvents.host({ kind: 'gettingStarted', action }),
            ),
          dismiss: () =>
            this.dispatchEvent(
              SessionUiEvents.host({
                kind: 'dismissBanner',
                banner: 'gettingStarted',
              }),
            ),
        }),
      })}
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'project-starter': ProjectStarter;
  }
}
