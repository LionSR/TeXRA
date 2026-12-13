/**
 * The dispatch card: what a run has fanned out, in its
 * conversation prelude. A `<wa-details>` headed by the counts of what it
 * lists and their outcomes ("5 scripts · 4 completed · 1 failed"),
 * with how many of them still run as a badge and "since <time>" from the
 * earliest child still running (the session view clears `runStartedAt` when
 * a run ends, so a finished fan-out carries no since), one row per
 * dispatched child run (`dispatchedChildren`: a script's calls are listed by
 * its stage; nested children indented under theirs). Every row is a
 * child of the session view: label, status, tone, latest line, and clock
 * facts come from `view.runs`; the host paints the glyph and the time. The
 * card's open state is the surface's (`RunSurface.disclosures`, key
 * {@link DISPATCH_GROUP_KEY}); a toggle goes out as a `group` action.
 * Selecting a row is the navigation.
 */

// Third-party imports
import { html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { styleMap } from 'lit/directives/style-map.js';
import { repeat } from 'lit/directives/repeat.js';

// Side-effect imports - register WA components used by this template
import '@awesome.me/webawesome/dist/components/badge/badge.js';
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

// Local imports
import {
  isLive,
  rollupOf,
  type RunId,
  formatCompactDuration,
} from '@texra-ai/worldline/schemas';
import { dispatchedChildren } from '@texra-ai/worldline/transcript';
import type { Surface } from '@texra/shared/session/surface';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { TickerController } from '@ui/litControllers/TickerController';
import {
  runStatus,
  runStatusLabel,
  runStatusLook,
  sectionCountLabel,
  statusGlyph,
} from '@ui/copy/runStatus';
import { TexraElement } from '@ui/litBase';
import { toneStyles } from '@ui/styles/toneStyles';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import {
  buttonResetDeclarations,
  truncateDeclarations,
} from '@ui/styles/controlStyles';
import { statusMark } from '@ui/wa/statusIcons';
import { toneVariant } from '@ui/wa/waVariant';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { dispatchSummary } from '@ui/copy/nestedRuns';
import { relativeTimestamp, TIME_OF_DAY } from '../formatters/timestampUtils';
import { dispatchDisclosureToggle } from './disclosureToggle';
import type { SessionView, RunView } from '@texra-ai/worldline/schemas';

/** The card's key in `RunSurface.disclosures` for its run. */
const DISPATCH_GROUP_KEY = 'dispatch';

const RUNNING = runStatusLook('running');
const WAITING = runStatusLook('waitingOnUser');

@customElement('background-tasks-panel')
export class BackgroundTasksPanel extends TexraElement {
  static override styles = [
    TexraElement.styles,
    toneStyles,
    css`
      :host {
        display: block;
      }

      wa-details.dispatch::part(base) {
        border-radius: var(--border-radius-large);
      }
      wa-details.dispatch::part(header) {
        padding: var(--wa-space-xs) var(--wa-space-s);
      }
      wa-details.dispatch::part(content) {
        padding: 0 var(--wa-space-2xs) var(--wa-space-2xs);
      }

      .dispatch-summary {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--wa-space-2xs);
        min-width: 0;
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-medium);
      }
      .dispatch-summary wa-icon {
        color: var(--wa-color-brand-on-quiet);
      }
      .dispatch-summary wa-badge::part(base) {
        font-size: var(--font-size-xs);
        line-height: var(--line-height-tight);
        padding: var(--wa-space-3xs) var(--wa-space-2xs);
      }
      .dispatch-since {
        font-weight: var(--font-weight-normal);
        font-variant-numeric: tabular-nums;
        color: var(--color-text-secondary);
      }

      .task-list {
        display: flex;
        flex-direction: column;
      }

      /* One row per child: the tone glyph, the label, the latest line, the
         clock, the chevron. Selecting the row opens the child. */
      .task-row {
        display: flex;
        align-items: center;
        gap: var(--wa-space-2xs);
        width: 100%;
        min-height: 1.75rem;
        padding: var(--wa-space-3xs) var(--wa-space-xs);
        padding-inline-start: calc(
          var(--wa-space-xs) + var(--tree-depth, 0) * var(--wa-space-m)
        );
        ${buttonResetDeclarations}
        border-radius: var(--border-radius);
        font-size: var(--font-size-sm);
        color: var(--wa-color-text-normal);
        text-align: start;
      }
      .task-row:hover {
        background: var(--surface-hover);
      }

      .task-icon {
        flex-shrink: 0;
        font-size: var(--font-size-sm);
        color: var(--tone-color);
      }

      .task-name {
        flex: 0 1 auto;
        min-width: 0;
        max-width: min(14rem, 45%);
        ${truncateDeclarations}
        font-weight: var(--font-weight-medium);
      }

      .task-latest {
        flex: 1 1 8rem;
        min-width: 0;
        ${truncateDeclarations}
        ${captionDeclarations}
      }

      .task-elapsed {
        flex-shrink: 0;
        margin-inline-start: auto;
        ${captionDeclarations}
        font-variant-numeric: tabular-nums;
      }
      .task-elapsed.is-approval {
        color: var(--tone-color);
      }

      .task-chevron {
        flex-shrink: 0;
        ${captionDeclarations}
      }
      :dir(rtl) .task-chevron {
        transform: scaleX(-1);
      }
    `,
  ];

  /** The dispatching run: the children it dispatched are the rows
   *  (`dispatchedChildren`: a script's calls live in its stage). */
  @property({ attribute: false }) run!: RunView;
  @property({ attribute: false }) view!: SessionView;
  /** The card's open state lives here (`groups`, key `dispatch`). */
  @property({ attribute: false }) surface!: Surface;

  /** The clock a running row's elapsed time ticks on. */
  private readonly _ticker = new TickerController(this, 1000);

  override render(): TemplateResult | typeof nothing {
    const run = this.run;
    const children = dispatchedChildren(run, this.view);
    if (children.length === 0) return nothing;
    const open =
      this.surface.runs.get(run.id)?.disclosures.get(DISPATCH_GROUP_KEY) !==
      false;

    // Count only the descendants listed here. A script's calls belong to
    // its stage. The same walk orders the visible rows and finds the first
    // start still on the clock, even below an already finished parent.
    const rows: { child: RunView; depth: number }[] = [];
    const outcomes = { completed: 0, failed: 0, cancelled: 0 };
    let since = Infinity;
    const visit = (
      runs: readonly RunView[],
      depth: number,
    ): RunView['rollup'] =>
      rollupOf(runs, (child) => {
        if (open) rows.push({ child, depth });
        if (child.outcome !== null) outcomes[child.outcome] += 1;
        if (isLive(child) && child.runStartedAt !== null)
          since = Math.min(since, child.runStartedAt);
        return visit(dispatchedChildren(child, this.view), depth + 1);
      });
    const rollup = visit(children, 0);
    // Approval bubbles through a script's calls to the child to open.
    const approval = children.some((child) => child.approval !== 'none');
    const summary = html`${waIcon('diagram-project')}
    ${dispatchSummary(rollup.kinds, outcomes)}${
      rollup.running > 0
        ? html`<wa-badge variant=${toneVariant(RUNNING.tone)} pill
            >${sectionCountLabel('running', String(rollup.running))}</wa-badge
          >`
        : nothing
    }${
      approval
        ? html`<wa-badge
            variant=${toneVariant(WAITING.tone)}
            pill
            role="img"
            aria-label=${runStatusLabel('waitingOnUser')}
            >${waIcon(statusGlyph(WAITING))}</wa-badge
          >`
        : nothing
    }${
      since === Infinity
        ? nothing
        : html`<span class="dispatch-since"
            >since ${TIME_OF_DAY.format(new Date(since))}</span
          >`
    }`;
    return html`
      <wa-details
        class="dispatch"
        ?open=${open}
        @wa-show=${this.handleToggle}
        @wa-hide=${this.handleToggle}
      >
        <span slot="summary" class="dispatch-summary">${summary}</span>
        ${
          open
            ? html`<div class="task-list" role="list">
                ${repeat(
                  rows,
                  ({ child }) => child.id,
                  ({ child, depth }) => this.renderChildRow(child, depth),
                )}
              </div>`
            : nothing
        }
      </wa-details>
    `;
  }

  private handleToggle(event: Event): void {
    dispatchDisclosureToggle(this, event, this.run.id, DISPATCH_GROUP_KEY);
  }

  private renderChildRow(child: RunView, depth: number): TemplateResult {
    const status = runStatus(child);
    // A run with nothing to say beyond its name is its name once.
    const said = child.latestLine ?? child.description ?? '';
    const latest = said === child.label ? '' : said;
    const label = `Open ${child.label}: ${status.word}`;
    return html`
      <button
        type="button"
        role="listitem"
        class=${classMap({
          'task-row': true,
          'focus-ring-inset': true,
          [`tone-${status.tone}`]: true,
        })}
        style=${styleMap({ '--tree-depth': String(depth) })}
        aria-label=${label}
        @click=${() => this.navigateToRun(child.id)}
      >
        ${statusMark(status, 'task-icon')}
        <span class="task-name">${child.label}</span>
        ${latest ? html`<span class="task-latest">${latest}</span>` : nothing}
        ${renderClock(child, this._ticker.now)}
        ${waIcon('chevron-right', { className: 'task-chevron' })}
      </button>
    `;
  }

  private navigateToRun(runId: RunId): void {
    this.dispatchEvent(SessionUiEvents.surface({ kind: 'select', runId }));
  }
}

/**
 * The row's clock: "approval" while the child waits on the user, the live
 * elapsed while it runs (the host ticks), else when it was last active.
 */
function renderClock(child: RunView, nowMs: number): TemplateResult {
  if (child.approval === 'own') {
    return html`<span class="task-elapsed is-approval tone-${WAITING.tone}"
      >approval</span
    >`;
  }
  if (child.runStartedAt !== null) {
    return html`<span class="task-elapsed"
      >${formatCompactDuration(nowMs - child.runStartedAt)}</span
    >`;
  }
  return relativeTimestamp(child.lastTimestamp, nowMs, 'task-elapsed');
}

declare global {
  interface HTMLElementTagNameMap {
    'background-tasks-panel': BackgroundTasksPanel;
  }
}
