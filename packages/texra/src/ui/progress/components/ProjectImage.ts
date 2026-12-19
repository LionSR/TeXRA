/**
 * A picture a message names by a path (`![caption](figures/plot.png)`). The
 * view cannot read the file, so the element asks the session for it and
 * draws what arrives; a click opens the picture at full size. Until then,
 * and when the picture cannot be shown, the caption stands in its place,
 * with the reason. A PDF is not drawn in the message: its caption is a file
 * link, which the host opens in its PDF reader.
 *
 * It renders in the light DOM, where the message's own image rules apply
 * and the transcript's delegated click handler finds the file link.
 */

// Third-party imports
import '@awesome.me/webawesome/dist/components/lightbox/lightbox.js';
import '@awesome.me/webawesome/dist/components/lightbox-item/lightbox-item.js';
import { SignalWatcher, type Signal } from '@lit-labs/signals';
import { LitElement, html, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

// Local imports
import { buildFileLinkSpan } from '@ui/progress/formatters/htmlBuilders';
import { SessionUiEvents, type ProjectImage } from '@ui/progress/uiEvents';

@customElement('project-image')
export class ProjectImageElement extends SignalWatcher(LitElement) {
  @property() path = '';
  @property() alt = '';

  @state() private image?: Signal.State<ProjectImage>;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  private get isPdf(): boolean {
    return this.path.toLowerCase().endsWith('.pdf');
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.isPdf) return;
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
    const caption = this.alt || this.path;
    if (this.isPdf) return buildFileLinkSpan(this.path, caption);
    const image = this.image?.get() ?? null;
    if (image === null) return html`${caption}`;
    if ('error' in image) return html`${caption} (${image.error})`;
    return html`<wa-lightbox
      ><wa-lightbox-item src=${image.url} alt=${caption}
        ><img src=${image.url} alt=${caption} /></wa-lightbox-item
    ></wa-lightbox>`;
  }
}
