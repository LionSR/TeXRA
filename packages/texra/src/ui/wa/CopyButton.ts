/**
 * One copy control per message, disclosure or code block. It renders in
 * the light DOM so each surface can place the button. A long conversation
 * only needs the native icon buttons until a reader asks for their hints.
 */

// Third-party imports
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';

// Local imports
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { CopyButtonController } from '@ui/litControllers/CopyButtonController';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { iconGlyph } from '@ui/wa/webAwesomeIcons';
import { isActivationKey } from '@ui/wa/keyActivation';

/** The three places a template puts a Copy button, each with its look. */
type CopyButtonLook = 'icon' | 'labeled' | 'code';

const LOOK_CLASS: Readonly<Record<CopyButtonLook, string | undefined>> = {
  icon: 'banner-content-copy',
  labeled: 'message-copy banner-content-copy',
  code: undefined,
};

/**
 * Keep an Enter/Space keydown from reaching an enclosing `<wa-details>`
 * summary, whose keydown handler toggles the panel and calls
 * `preventDefault()`, which would also cancel the button's own activation.
 * The click the browser synthesizes from the key still happens.
 */
function stopSummaryToggleKeydown(event: KeyboardEvent): void {
  if (isActivationKey(event)) event.stopPropagation();
}

/** Numbers each instance: its button renders into the light DOM beside
 *  every other copy button, where its tooltip's `for` must be unique. */
let instanceCount = 0;

@customElement('copy-button')
export class CopyButton extends LitElement {
  /** The text the button copies. */
  @property({ attribute: false }) text = '';
  /** The button's name and its hover hint before a copy. */
  @property({ attribute: false }) label = 'Copy';
  @property({ attribute: false }) look: CopyButtonLook = 'icon';

  @state() private interacted = false;

  private readonly copier = new CopyButtonController(this);
  private readonly buttonId = `copy-button-${++instanceCount}`;

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.style.display = 'contents';
    // The host receives keydown before any enclosing summary.
    this.addEventListener('keydown', stopSummaryToggleKeydown);
    const first = { capture: true, once: true };
    this.addEventListener('focus', this.showHint, first);
    this.addEventListener('mouseover', this.showHint, first);
  }

  // Connecting the tooltip during capture lets its anchor see the first
  // event. The button and its accessible name are present from the start.
  private showHint(): void {
    this.interacted = true;
    this.performUpdate();
  }

  /**
   * A click inside a `<wa-details>` summary would also toggle the panel,
   * and a slotted custom button can still trigger the native summary's
   * default action, so the click stops here.
   */
  private handleClick = (event: Event): void => {
    event.preventDefault();
    event.stopPropagation();
    void this.copier.copy(this.text);
  };

  override render(): TemplateResult {
    const { copied } = this.copier;
    const title = copied ? 'Copied!' : this.label;
    const className = [LOOK_CLASS[this.look], copied ? 'copy-success' : '']
      .filter(Boolean)
      .join(' ');
    if (this.look === 'labeled')
      return renderLabeledActionButton({
        id: this.buttonId,
        className,
        label: title,
        text: copied ? 'Copied' : 'Copy',
        tooltip: title,
        onClick: this.handleClick,
      });
    // Keep the click on the hint's anchor. Web Awesome sees the activation
    // there even though the click must never reach an enclosing summary.
    return html`<span
        id=${this.buttonId}
        class="action-icon-button ${className}"
        @click=${this.handleClick}
      >
        <button type="button" class="action-icon-button" aria-label=${title}>
          ${iconGlyph(ACTION_ICON.copy)}
          <span class="action-button-label">${title}</span>
        </button>
      </span>
      ${
        this.interacted
          ? html`<wa-tooltip for=${this.buttonId}>${title}</wa-tooltip>`
          : nothing
      }`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'copy-button': CopyButton;
  }
}
