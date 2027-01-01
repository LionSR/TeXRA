// The base classes every webview component extends, so a component names only
// its own rules: `static override styles = [TexraElement.styles, css…]`.

// Third-party imports
import { SignalWatcher } from '@lit-labs/signals';
import { LitElement, type CSSResultGroup } from 'lit';

// Local imports - shared styles
import { commonViewStyles, designTokens } from '@ui/styles';

/** Frozen: every subclass holds this one array by reference. */
const baseStyles: CSSResultGroup = [designTokens, commonViewStyles];
Object.freeze(baseStyles);

/** Base for a webview component: adopts the shared token and view sheets. */
export class TexraElement extends LitElement {
  static override styles: CSSResultGroup = baseStyles;
}

/** `TexraElement` that also re-renders when a signal it reads changes. */
export class TexraSignalElement extends SignalWatcher(TexraElement) {}
