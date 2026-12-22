/**
 * Desktop Activity groups work by conversation. Inline, a script's own
 * stage already lists the calls it started.
 */

// Third-party imports
import { HashMap } from 'effect';
import {
  html,
  css,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { guard } from 'lit/directives/guard.js';
import { customElement, property } from 'lit/decorators.js';
import { styleMap } from 'lit/directives/style-map.js';
import { repeat } from 'lit/directives/repeat.js';

// Side-effect imports - register WA components used by this template
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

// Local imports
import {
  isInterrupted,
  joinFacts,
  rollupOf,
  formatCompactDuration,
  truncateSummary,
  turnStartedAt,
} from '@texra-ai/worldline/schemas';
import { stageChildIds } from '@texra-ai/worldline/transcript';
import type { RunSurface } from '@texra/shared/session/surface';
import { desktopChildren } from '@ui/progress/desktopActivity';
import { ageOf } from '@ui/copy/format';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { TickerController } from '@ui/litControllers/TickerController';
import { runStatus, runStatusLook } from '@ui/copy/runStatus';
import { TexraElement } from '@ui/litBase';
import { toneStyles } from '@ui/styles/toneStyles';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import {
  buttonResetDeclarations,
  truncateDeclarations,
} from '@ui/styles/controlStyles';
import { statusMark } from '@ui/wa/statusIcons';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { agentNameBeside, dispatchSummary } from '@ui/copy/nestedRuns';
import { queuedInputLabel } from '@ui/copy/queuedMessages';
import { relativeTimestamp } from '../formatters/timestampUtils';
import {
  activitySectionStyles,
  renderActivitySection,
} from './activitySection';
import { childrenChanged } from '../sessionProperties';
import { dispatchDisclosureToggle } from './disclosureToggle';
import type { SessionListing, RunView } from '@texra-ai/worldline/schemas';

/** The card's key in `RunSurface.disclosures` for its run. */
const DISPATCH_GROUP_KEY = 'dispatch';

const WAITING = runStatusLook('waitingOnUser');

interface Activity {
  readonly owner: RunView;
  readonly view: SessionListing;
}

@customElement('background-tasks-panel')
export class BackgroundTasksPanel extends TexraElement {
  static override styles = [
    TexraElement.styles,
    toneStyles,
    activitySectionStyles,
    css`
      :host {
        display: block;
        --row-inset: var(--wa-space-xs);
      }

      :host(:not([side])) {
        margin-block-start: var(--wa-space-xs);
        /* The card's body is inset already; rows line up with its heading. */
        --row-inset: var(--wa-space-2xs);
      }

      .dispatch-summary {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--wa-space-2xs);
        min-width: 0;
        font-size: var(--font-size);
        font-weight: var(--font-weight-medium);
      }
      .dispatch-icon {
        color: var(--wa-color-brand-on-quiet);
      }
      /* What waits on the person, as a run row says it: the mark and the
         word in the status's tone. */
      .dispatch-waiting {
        display: inline-flex;
        align-items: center;
        gap: var(--wa-space-3xs);
        color: var(--tone-color);
      }

      .task-list {
        display: flex;
        flex-direction: column;
      }

      /* Conversations open on click. Running jobs have their own Stop button. */
      .task-row {
        ${buttonResetDeclarations}
        padding-inline-start: calc(
          var(--row-inset) + var(--tree-depth, 0) * var(--wa-space-m)
        );
        text-align: start;
      }
      :host(:not([side])) .task-row {
        display: flex;
        align-items: center;
        gap: var(--wa-space-2xs);
        width: 100%;
        min-height: 1.75rem;
        padding-block: var(--wa-space-3xs);
        padding-inline-end: var(--row-inset);
        border-radius: var(--border-radius);
        font-size: var(--font-size);
        color: var(--wa-color-text-normal);
      }
      button.task-row:hover {
        background: var(--surface-hover);
      }

      .task-icon {
        flex-shrink: 0;
        font-size: var(--font-size);
        color: var(--tone-color);
      }

      /* One cell of the side panel's row, and part of the wide row's line. */
      .task-text {
        display: contents;
      }
      :host([side]) .task-text {
        display: flex;
        align-items: baseline;
        gap: var(--wa-space-xs);
        min-width: 0;
      }

      .task-name {
        flex: 0 1 auto;
        min-width: 0;
        max-width: min(14rem, 45%);
        ${truncateDeclarations}
        font-weight: var(--font-weight-medium);
      }

      /* The agent's name, as messages between agents give it. */
      .task-agent {
        flex: 0 0 auto;
        max-width: 10rem;
        ${truncateDeclarations}
        ${captionDeclarations}
      }

      .task-queued {
        flex-shrink: 0;
        ${captionDeclarations}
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

      /* The kit's selected row (.is-row[aria-current]). */
      :host([side]) .task-row[aria-current='true'] {
        background: var(--surface-selected);
      }

      :host([side]) .task-name {
        flex-grow: 1;
        max-width: none;
        font-weight: var(--font-weight-normal);
      }

      :host([side]) .task-row.background {
        cursor: default;
      }

      .task-chevron {
        flex-shrink: 0;
        ${captionDeclarations}
      }
    `,
  ];

  @property({ type: Boolean }) side = false;
  @property({
    attribute: false,
    hasChanged: (next: Activity, before?: Activity) =>
      next.owner.id !== before?.owner.id ||
      childrenChanged(before.view, next.view, next.owner.id),
  })
  activity!: Activity;
  @property({ attribute: false }) controls?: RunSurface;
  @property({ attribute: false }) selected: RunView['id'] | null = null;

  /** The clock a running row's elapsed time ticks on. */
  private readonly _ticker = new TickerController(this, 1000);

  private readonly rows: { child: RunView; depth: number }[] = [];
  private summary: TemplateResult | typeof nothing = nothing;

  override willUpdate(changed: PropertyValues<this>): void {
    if (!changed.has('activity') && !changed.has('side')) return;
    const { owner, view } = this.activity;
    this.rows.length = 0;
    // A descendant can still be running after its parent finishes.
    const outcomes = { completed: 0, failed: 0, cancelled: 0 };
    let approval = false;
    const visit = (parent: RunView, depth: number): RunView['rollup'] =>
      rollupOf(
        this.side
          ? [...desktopChildren(view, parent)]
          : stageChildIds(parent, view, undefined).map((id) =>
              HashMap.getUnsafe(view.runs, id),
            ),
        (child) => {
          this.rows.push({ child, depth });
          const { standing } = child;
          if (standing.kind === 'ended') outcomes[standing.outcome] += 1;
          if (child.approval !== 'none') approval = true;
          return this.side && child.identity.kind !== 'agent'
            ? rollupOf([])
            : visit(child, depth + 1);
        },
      );
    const rollup = visit(owner, 0);
    // The side list has a plain heading; only the inline card counts.
    if (this.side) return;
    this.summary = html`${waIcon(ACTION_ICON.activity, { className: 'dispatch-icon' })}
    ${dispatchSummary(rollup, outcomes)}${
      approval
        ? html`<span class="dispatch-waiting tone-${WAITING.tone}"
            >${statusMark(WAITING)}${WAITING.word}</span
          >`
        : nothing
    }`;
  }

  override render(): TemplateResult | typeof nothing {
    if (!this.rows.length) return nothing;
    const list = (limit: number) => html`
      <div class="task-list" role="list">
        ${repeat(
          this.rows.slice(0, limit),
          ({ child }) => child.id,
          ({ child, depth }) => {
            const current = this.selected === child.id;
            const now = this._ticker.now;
            return guard([child, depth, current, now], () =>
              this.renderChildRow(child, depth, current, now),
            );
          },
        )}
      </div>
    `;
    if (this.side) {
      const agents = this.activity.owner.rollup.kinds.agent;
      const heading =
        agents === 0
          ? 'Jobs'
          : agents === this.rows.length
            ? 'Agents'
            : 'Agents and jobs';
      return renderActivitySection(
        this,
        this.activity.owner.id,
        this.controls,
        DISPATCH_GROUP_KEY,
        heading,
        this.rows.length,
        list,
        // Never tuck an unanswered request or a job's Stop control behind Show more.
        this.rows.findLastIndex(
          ({ child }) =>
            child.approval === 'own' ||
            child.actions.includes('stop') ||
            child.id === this.selected,
        ) + 1,
      );
    }
    const open = this.controls?.disclosures.get(DISPATCH_GROUP_KEY) !== false;
    return html`
      <wa-details
        class="panel-collapsible"
        ?open=${open}
        @wa-show=${this.handleToggle}
        @wa-hide=${this.handleToggle}
      >
        <span slot="summary" class="dispatch-summary">${this.summary}</span>
        ${open ? list(this.rows.length) : nothing}
      </wa-details>
    `;
  }

  private handleToggle(event: Event): void {
    dispatchDisclosureToggle(
      this,
      event,
      this.activity.owner.id,
      DISPATCH_GROUP_KEY,
    );
  }

  private renderChildRow(
    child: RunView,
    depth: number,
    current: boolean,
    now: number,
  ): TemplateResult {
    const status = runStatus(child);
    const latest =
      child.resultPreview ?? truncateSummary(child.latestLine ?? '', 180);
    const detail = latest === child.title ? '' : latest;
    const name = agentNameBeside(child);
    const queued = queuedInputLabel(
      child.queuedFollowUps,
      this.side ? 'narrow' : 'long',
    );
    const hint = joinFacts([name, child.title, status.word, queued, detail]);
    const indent = styleMap({ '--tree-depth': String(depth) });
    const meta = renderClock(child, now);
    const rowClass = this.side ? 'task-row summary-row' : 'task-row';
    const description = html`
      ${statusMark(status, 'task-icon')}
      <span class="task-text">
        ${name === undefined ? nothing : html`<span class="task-agent">${name}</span>`}
        <span class="task-name">${child.title}</span>
        ${queued ? html`<span class="task-queued">${queued}</span>` : nothing}
      </span>
      ${detail && !this.side ? html`<span class="task-latest">${detail}</span>` : nothing}
    `;
    // Open a job to answer its request or inspect an interrupted run.
    if (
      this.side &&
      child.identity.kind !== 'agent' &&
      child.approval !== 'own' &&
      !isInterrupted(child)
    )
      return html`<div
        class="${rowClass} background tone-${status.tone}"
        role="listitem"
        style=${indent}
        title=${hint}
      >
        ${description}
        ${
          child.actions.includes('stop')
            ? renderIconActionButton({
                id: `stop-${child.id}`,
                icon: ACTION_ICON.stop,
                label: `Stop ${child.title}`,
                onClick: () =>
                  this.dispatchEvent(SessionUiEvents.stopTask(child)),
              })
            : meta
        }
      </div>`;
    return html`
      <button
        type="button"
        role="listitem"
        class="${rowClass} focus-ring-inset tone-${status.tone}"
        style=${indent}
        aria-label=${`Open ${joinFacts([name, child.title])}: ${status.word}`}
        aria-current=${String(current)}
        title=${hint}
        @click=${() =>
          this.dispatchEvent(
            SessionUiEvents.surface({ kind: 'select', runId: child.id }),
          )}
      >
        ${description} ${meta}
        ${this.side ? nothing : waIcon('chevron-right', { className: 'task-chevron' })}
      </button>
    `;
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
  const startedAt = turnStartedAt(child);
  if (startedAt !== null) {
    return html`<span class="task-elapsed"
      >${formatCompactDuration(nowMs - startedAt)}</span
    >`;
  }
  return relativeTimestamp(
    child.lastTimestamp,
    ageOf(child.lastTimestamp, nowMs),
    'task-elapsed',
  );
}

declare global {
  interface HTMLElementTagNameMap {
    'background-tasks-panel': BackgroundTasksPanel;
  }
}
