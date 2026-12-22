// Third-party imports
import { css, html, nothing, type TemplateResult } from 'lit';

// Local imports - progress view
import type { RunId } from '@texra-ai/worldline/schemas';
import type { RunSurface } from '@texra/shared/session/surface';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { dispatchDisclosureToggle } from './disclosureToggle';

const PREVIEW_SIZE = 6;

/** Each list remembers its disclosure and how much the reader revealed on
 * this task. Only the visible rows get a template. */
export function renderActivitySection(
  host: HTMLElement,
  runId: RunId,
  controls: RunSurface | undefined,
  key: string,
  heading: string,
  count: number,
  renderRows: (limit: number) => TemplateResult,
  keepVisible = 0,
): TemplateResult | typeof nothing {
  if (!count) return nothing;
  const preview = Math.max(PREVIEW_SIZE, keepVisible);
  const open = controls?.disclosures.get(key) !== false;
  const toggle = (event: Event) =>
    dispatchDisclosureToggle(host, event, runId, key);
  const moreKey = key + ':all';
  const all = controls?.disclosures.get(moreKey) ?? false;
  return html`
    <section aria-label=${heading}>
      <wa-details
        class="activity-section"
        ?open=${open}
        @wa-show=${toggle}
        @wa-hide=${toggle}
      >
        <span slot="summary">${heading}</span>
        ${open ? renderRows(all ? count : preview) : nothing}
        ${
          open && count > preview
            ? renderLabeledActionButton({
                kind: 'ghost',
                className: 'is-compact',
                text: all ? 'Show less' : `Show ${count - preview} more`,
                expanded: all,
                onClick: () =>
                  host.dispatchEvent(
                    SessionUiEvents.surface({
                      kind: 'group',
                      runId,
                      key: moreKey,
                      expanded: !all,
                    }),
                  ),
              })
            : nothing
        }
      </wa-details>
    </section>
  `;
}

/** Files and tasks share the same quiet, unboxed section and row geometry. */
export const activitySectionStyles = css`
  .activity-section::part(base) {
    background: transparent;
    border: 0;
  }
  .activity-section::part(header) {
    padding: var(--wa-space-2xs) var(--wa-space-xs);
    color: var(--color-text-secondary);
    font-weight: var(--font-weight-medium);
    font-size: var(--font-size);
  }
  .activity-section::part(content) {
    padding: var(--wa-space-3xs) 0 0;
  }
  .activity-section::part(icon) {
    font-size: var(--font-size-caption);
  }
  .summary-row {
    display: grid;
    grid-template-columns: var(--font-size-icon) minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--wa-space-3xs) var(--wa-space-s);
    box-sizing: border-box;
    min-height: var(--height-control);
    width: 100%;
    padding: var(--wa-space-3xs) var(--wa-space-xs);
    border-radius: var(--border-radius);
    color: var(--wa-color-text-normal);
    font-size: var(--font-size);
  }
  .summary-row:is(button, [role='button']):hover {
    background: var(--surface-hover);
  }
  .summary-meta {
    color: var(--color-text-secondary);
    font-size: var(--font-size-caption);
  }
`;
