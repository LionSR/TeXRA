/**
 * A picture a message names by a path inside the project
 * (`![caption](figures/plot.png)`). The view cannot read the file, so the
 * element asks the session for it and draws what arrives; a click opens the
 * picture at full size. Until then, and when the picture cannot be shown,
 * the caption stands in its place, with the reason.
 *
 * It renders in the light DOM, where the message's own image rules apply.
 */

// Third-party imports
import '@awesome.me/webawesome/dist/components/lightbox/lightbox.js';
import '@awesome.me/webawesome/dist/components/lightbox-item/lightbox-item.js';
import { SignalWatcher, type Signal } from '@lit-labs/signals';
import { LitElement, html, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

// Local imports
import { SessionUiEvents, type ProjectImage } from '@ui/progress/uiEvents';

@customElement('project-image')
export class ProjectImageElement extends SignalWatcher(LitElement) {
  @property() path = '';
  @property() alt = '';

  @state() private image?: Signal.State<ProjectImage>;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.dispatchEvent(
      SessionUiEvents.image({
        path: this.path,
        show: (image) => {
          this.image = image;
        },
      }),
    );
  }

  override render(): TemplateResult {
    const image = this.image?.get() ?? null;
    const caption = this.alt || this.path;
    if (image === null) return html`${caption}`;
    if ('error' in image) return html`${caption} (${image.error})`;
    return html`<wa-lightbox
      ><wa-lightbox-item src=${image.url} alt=${caption}
        ><img src=${image.url} alt=${caption} /></wa-lightbox-item
    ></wa-lightbox>`;
  }
}
