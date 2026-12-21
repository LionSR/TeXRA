// Third-party imports
import { css, html, nothing, type TemplateResult } from 'lit';

// Local imports
import type { GettingStartedAction } from '@texra/shared/session/hostRequest';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { GETTING_STARTED_ACTION_PRESENTATION } from '@ui/copy/onboarding';
import {
  captionDeclarations,
  detailTextDeclarations,
} from '@ui/styles/commonViewStyles';
import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { waIcon } from '@ui/wa/webAwesomeIcons';

/**
 * The layout every getting-started surface shares: a stack of bands
 * (`.bands`), each its name beside its rows, or above them where the stack
 * is narrow. The welcome page is a stack of them; the project starter a
 * folder with no LaTeX files gets is one.
 */
export const welcomeBandStyles = css`
  :host {
    /* A row's leading column, and where its text starts past it. */
    --row-lead-width: 1.25rem;
    --row-text-inset: calc(var(--row-lead-width) + var(--wa-space-s));
  }
  .bands {
    container: welcome / inline-size;
    border-top: var(--border-thin) solid var(--color-border);
  }

  .band {
    display: grid;
    gap: var(--wa-space-2xs) var(--wa-space-xl);
    padding-block: var(--wa-space-xs);
    border-bottom: var(--border-thin) solid var(--color-border);
  }

  .band-name {
    margin: 0;
    ${detailTextDeclarations}
    font-weight: var(--font-weight-normal);
    line-height: var(--height-control);
  }

  .band-rows {
    min-width: 0;
  }

  @container welcome (min-width: 560px) {
    .band {
      grid-template-columns: 6rem minmax(0, 1fr);
    }
  }

  /* Rows share one leading column, so icons and checkboxes line up down
     the stack. */
  .row {
    display: flex;
    align-items: center;
    gap: var(--wa-space-s);
    min-height: var(--height-control);
    padding-block: var(--wa-space-3xs);
  }

  .row-lead {
    display: grid;
    flex: none;
    place-items: center;
    width: var(--row-lead-width);
    color: var(--color-text-secondary);
  }

  .row-text {
    flex: 1;
    min-width: 0;
  }

  .row-name {
    display: block;
    font-weight: var(--font-weight-medium);
    overflow-wrap: anywhere;
  }

  .row-detail {
    display: block;
    ${captionDeclarations}
    overflow-wrap: anywhere;
  }

  .row-end {
    display: flex;
    flex: none;
    align-items: center;
  }

  /* A button without a fill ends on its label, as the statuses do. */
  .row-end > .btn-ghost {
    margin-inline-end: calc(
      -1 * (var(--control-padding-inline) + var(--border-thin))
    );
  }

  /* A row's buttons when it has several: under its text, in its column. */
  .row-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--wa-space-xs);
    padding-block: var(--wa-space-3xs) var(--wa-space-2xs);
    padding-inline-start: var(--row-text-inset);
  }
`;

/** One band: its name, and its rows under an id the name labels. */
export function renderBand(band: {
  readonly id: string;
  readonly name: string;
  readonly rows: unknown;
}): TemplateResult {
  return html`<section class="band" aria-labelledby=${band.id}>
    <h2 id=${band.id} class="band-name">${band.name}</h2>
    <div class="band-rows">${band.rows}</div>
  </section>`;
}

/** One row: what it is, a line about it, and its status or action. */
export function renderRow(row: {
  readonly lead: TemplateResult;
  readonly name: string;
  readonly detail?: string | TemplateResult;
  readonly end?: TemplateResult;
}): TemplateResult {
  return html`<div class="row">
    <span class="row-lead" aria-hidden="true">${row.lead}</span>
    <span class="row-text">
      <span class="row-name">${row.name}</span>
      ${
        row.detail === undefined
          ? nothing
          : html`<span class="row-detail">${row.detail}</span>`
      }
    </span>
    <span class="row-end">${row.end ?? nothing}</span>
  </div>`;
}

/**
 * The ways to get a paper into a folder with no LaTeX files: an Overleaf
 * clone, an arXiv download. `dismiss` is given where the offer
 * stays on screen beside the prompt.
 */
export function renderProjectStarter(starter: {
  start(action: GettingStartedAction): void;
  dismiss?: () => void;
}): TemplateResult {
  const action = (name: GettingStartedAction, kind: 'secondary' | 'ghost') => {
    const { icon, label } = GETTING_STARTED_ACTION_PRESENTATION[name];
    return renderLabeledActionButton({
      icon,
      text: label,
      kind,
      onClick: () => starter.start(name),
    });
  };
  const { dismiss } = starter;
  return html`${renderRow({
      lead: waIcon('file'),
      name: 'No LaTeX files yet',
      end:
        dismiss === undefined
          ? undefined
          : renderIconActionButton({
              icon: ACTION_ICON.dismiss,
              id: 'dismissGettingStarted',
              label: 'Dismiss getting started for this session',
              tooltip: 'Dismiss for this session',
              onClick: dismiss,
            }),
    })}
    <div
      id="gettingStartedActions"
      class="row-actions"
      role="group"
      aria-label="Getting started actions"
    >
      ${action('cloneOverleaf', 'secondary')}
      ${action('downloadArxiv', 'ghost')}
    </div>`;
}
