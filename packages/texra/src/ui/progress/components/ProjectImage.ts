/**
 * A picture a message names by a project path or a stored media reference.
 * The view asks the session for its bytes and draws what arrives; a click
 * opens the picture at full size. Until then, and when the picture cannot be
 * shown, the caption stands in its place, with the reason. A project PDF is
 * not drawn in the message: its caption is a file link the host opens.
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
import type { StoredMedia } from '@texra-ai/worldline/schemas';
import { buildFileLinkSpan } from '@ui/progress/formatters/htmlBuilders';
import {
  SessionUiEvents,
  type ProjectImage,
  type ProjectImageSource,
} from '@ui/progress/uiEvents';

@customElement('project-image')
export class ProjectImageElement extends SignalWatcher(LitElement) {
  @property() path = '';
  @property({ attribute: false }) media?: StoredMedia;
  @property() alt = '';

  @state() private image?: Signal.State<ProjectImage>;

  private get source(): ProjectImageSource {
    return this.media ?? this.path;
  }

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  private get isPdf(): boolean {
    return (
      typeof this.source === 'string' &&
      this.source.toLowerCase().endsWith('.pdf')
    );
  }

  override connectedCallback(): void {
    super.connectedCallback();
    if (this.isPdf) return;
    this.dispatchEvent(
      SessionUiEvents.image({
        source: this.source,
        show: (image) => {
          this.image = image;
        },
      }),
    );
  }

  override render(): TemplateResult {
    const caption =
      this.alt ||
      (typeof this.source === 'string'
        ? this.source
        : (this.source.reference ?? this.source.name));
    if (typeof this.source === 'string' && this.isPdf)
      return buildFileLinkSpan(this.source, caption);
    const image = this.image?.get() ?? null;
    if (image === null) return html`${caption}`;
    if ('error' in image) return html`${caption} (${image.error})`;
    return html`<wa-lightbox
      ><wa-lightbox-item src=${image.url} alt=${caption}
        ><img src=${image.url} alt=${caption} /></wa-lightbox-item
    ></wa-lightbox>`;
  }
}
