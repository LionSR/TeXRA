// Third-party imports
import '@awesome.me/webawesome/dist/components/tooltip/tooltip.js';
import { html, type TemplateResult } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';

interface TooltipAnchor {
  /** Unique in the shadow root: the tooltip finds its anchor by it. */
  readonly id: string;
  readonly className: string;
  readonly content: unknown;
  readonly tooltip: unknown;
  readonly placement?: 'top-end';
}

/**
 * A figure whose detail is in a tooltip. The anchor is a tab stop, so a
 * keyboard reaches the detail a pointer reads on hover.
 */
export function renderTooltipAnchor(anchor: TooltipAnchor): TemplateResult {
  // prettier-ignore
  return html`<span id=${anchor.id} class=${anchor.className} tabindex="0">${anchor.content}</span><wa-tooltip for=${anchor.id} placement=${ifDefined(anchor.placement)}>${anchor.tooltip}</wa-tooltip>`;
}
