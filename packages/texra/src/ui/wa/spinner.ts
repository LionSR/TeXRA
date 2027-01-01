// Third-party imports
import WaSpinner from '@awesome.me/webawesome/dist/components/spinner/spinner.js';
import { css, html, type TemplateResult } from 'lit';
import { ifDefined } from 'lit/directives/if-defined.js';

// Stop both of the spinner's animations under prefers-reduced-motion. The
// stroke animates on the inner .indicator circle, which is not a part, so no
// outside stylesheet reaches it: the rule joins the element's own sheets.
WaSpinner.elementStyles.push(css`
  @media (prefers-reduced-motion: reduce) {
    svg,
    .indicator {
      animation: none !important;
    }
  }
`);

/** The one `<wa-spinner>` template, hidden from assistive technology like a
 *  decorative `waIcon()`: words beside every spinner say what is running. */
export function waSpinner(className?: string): TemplateResult {
  // prettier-ignore
  return html`<wa-spinner class=${ifDefined(className)} aria-hidden="true"></wa-spinner>`;
}
