// Third-party imports
import { HashMap, Iterable } from 'effect';
import {
  css,
  html,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { repeat } from 'lit/directives/repeat.js';
import { when } from 'lit/directives/when.js';

// Local imports
import {
  runExpanded,
  shownRun,
  isRunUnseen,
  type Surface,
} from '@texra/shared/session/surface';
import {
  runListingProperty,
  taskListProperty,
} from '@ui/progress/sessionProperties';
import { TickerController } from '@ui/litControllers/TickerController';
import { ageOf } from '@ui/copy/format';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { EMPTY_TASK_LIST } from '@ui/copy/nestedRuns';
import { RUN_LIST_SECTIONS, runSection } from '@ui/copy/runStatus';
import { overlineDeclarations } from '@ui/styles/commonViewStyles';
import { toneStyles } from '@ui/styles/toneStyles';
import { TexraElement } from '@ui/litBase';

// Side-effect imports - register WA components
import '@awesome.me/webawesome/dist/components/badge/badge.js';
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/tooltip/tooltip.js';
import './WorktreeChip';
import { renderEmptyState } from '@ui/wa/emptyState';
import { matchesQuery } from '@ui/wa/listInteraction';
import { layoutStyles } from '../styles/logStyles';
import { runTabsContainerStyles } from './RunTabsContainer.styles';
import { RunTab } from './RunTab';
import {
  runViewOf,
  needsUser,
  type SessionView,
  type RunView,
  type RunId,
  topRuns,
} from '@texra-ai/worldline/schemas';

// =============================================================================
// RunTabs: the list
// =============================================================================

/** Give each section a slot. A task can move to another section without
 * disconnecting its row or blurring a rename field in use. */
@customElement('run-sections')
class RunSections extends TexraElement {
  static override styles = [
    TexraElement.styles,
    toneStyles,
    css`
      :host {
        display: block;
      }
      .group-heading {
        display: flex;
        align-items: center;
        gap: var(--wa-space-2xs);
        padding: var(--wa-space-xs) var(--wa-space-xs) var(--wa-space-3xs);
        ${overlineDeclarations}
      }
      .group-heading .group-count {
        font-weight: var(--font-weight-normal);
        color: var(--color-text-secondary);
      }
      .group-heading.tone-warning {
        color: var(--tone-color);
      }
    `,
  ];

  private readonly counts = new Map<string, number>();

  private countRows(event: Event): void {
    const slot = event.currentTarget as HTMLSlotElement;
    this.counts.set(slot.name, slot.assignedElements().length);
    this.requestUpdate();
  }

  override render() {
    return RUN_LIST_SECTIONS.map(({ section, word, tone }) => {
      const count = this.counts.get(section);
      return html`
        ${
          count
            ? html`<div class="group-heading tone-${tone}">
                <span>${word}</span>
                <span class="group-count">${count}</span>
              </div>`
            : nothing
        }
        <slot name=${section} @slotchange=${this.countRows}></slot>
      `;
    });
  }
}

@customElement('run-tabs')
export class RunTabs extends TexraElement {
  static override styles = [
    TexraElement.styles,
    layoutStyles,
    runTabsContainerStyles,
  ];

  @property(runListingProperty) view!: SessionView;
  @property(taskListProperty) surface!: Surface;
  /** Only top-level rows, no tree, for the Active-now strip. */
  @property({ type: Boolean }) topLevelOnly = false;
  /** Streams that need the user or are still running; `recent` is left
   *  out. */
  @property({ type: Boolean }) activeOnly = false;
  /** Group headings (Running, Waiting for input, Interrupted, Recent). */
  @property({ type: Boolean }) sections = false;
  /** The desktop project list offers Delete and keeps finished scripts in Activity. */
  @property({ type: Boolean }) projectRail = false;

  private readonly ticker = new TickerController(this, 30_000);

  private deletedRow?: number;

  /** After a deletion, hand focus to the next task in reading order. */
  private orderedTabs(): RunTab[] {
    const groups =
      this.renderRoot.querySelector<RunSections>('run-sections')?.shadowRoot;
    const roots = groups
      ? [...groups.querySelectorAll('slot')].flatMap((slot) =>
          slot.assignedElements(),
        )
      : [this.renderRoot];
    return roots.flatMap((root) => [
      ...root.querySelectorAll<RunTab>('run-tab'),
    ]);
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (!changed.has('view')) return;
    // A task can start between ticks. Its tooltip must not put it in the future.
    this.ticker.refresh();
    // Only a row that actually disappears, and still holds focus at that
    // moment, should hand it on. The menu may be in the browser's top layer.
    const focused = this.shadowRoot?.activeElement;
    if (
      focused instanceof RunTab &&
      !HashMap.has(this.view.runs, focused.run.id)
    )
      this.deletedRow = this.orderedTabs().indexOf(focused);
  }

  protected override updated(): void {
    if (this.deletedRow === undefined) return;
    const rows = this.orderedTabs();
    const next = rows[this.deletedRow] ?? rows.at(-1);
    this.deletedRow = undefined;
    next?.focus();
  }

  /** A run is listed when it or any run under it matches the filter. */
  private matchesSearch(run: RunView, query: string): boolean {
    return (
      matchesQuery(`${run.label} ${run.title}`, query) ||
      run.childIds.some((id) =>
        this.matchesSearch(HashMap.getUnsafe(this.view.runs, id), query),
      )
    );
  }

  // Finished scripts live in Activity. A child they started may still
  // need attention, so keep its row under the nearest visible task.
  private *listedChildren(run: RunView): Generator<RunView, void> {
    if (this.topLevelOnly) return;
    for (const id of run.childIds) {
      const child = HashMap.getUnsafe(this.view.runs, id);
      if (child.identity.kind === 'process') continue;
      if (
        this.projectRail &&
        child.identity.kind === 'script' &&
        child.outcome !== null
      )
        yield* this.listedChildren(child);
      else yield child;
    }
  }

  private renderNode(run: RunView, selected: RunId | null): TemplateResult {
    // A collapsed branch needs only the first visible child for its
    // chevron. If expanded, let Lit consume the rest in order.
    const children = this.listedChildren(run);
    const first = children.next();
    const expanded = !first.done && runExpanded(this.surface, run);
    return html`
      <run-tab
        .age=${ageOf(run.lastTimestamp, this.ticker.now)}
        .run=${run}
        ?active=${run.id === selected}
        ?unseen=${isRunUnseen(this.surface, run)}
        ?expandable=${!first.done}
        ?expanded=${expanded}
        ?projectRail=${this.projectRail}
      ></run-tab>
      ${
        expanded
          ? html`<div class="child-runs">
              ${repeat(
                Iterable.prepend(children, first.value),
                (child) => child.id,
                (child) => this.renderNode(child, selected),
              )}
            </div>`
          : nothing
      }
    `;
  }

  override render(): TemplateResult {
    const view = this.view;
    const surface = this.surface;
    const selected = shownRun(surface);
    // Only the selected row's ancestors can hold it. A collapsed branch
    // still counts, but a branch excluded from this list does not.
    let shown = runViewOf(view, selected);
    if (!this.topLevelOnly && shown) {
      for (const { id } of shown.ancestors.toReversed()) {
        if (!shown || shown.identity.kind === 'process') break;
        shown = runViewOf(view, id);
      }
    }
    const renderRows = (runs: readonly RunView[]) =>
      html`${repeat(
        runs,
        (run) => run.id,
        (run) =>
          html`<div
            slot=${this.sections ? runSection(run) : nothing}
            class=${classMap({
              'run-node': true,
              'holds-shown': run.id === shown?.id,
            })}
          >
            ${this.renderNode(run, selected)}
          </div>`,
      )}`;

    const query = surface.search;
    const top = topRuns(view).filter(
      (run) =>
        (!this.activeOnly || runSection(run) !== 'recent') &&
        (query === '' || this.matchesSearch(run, query)),
    );

    let body: TemplateResult;
    if (!this.sections) {
      // Check each tree once and preserve the view's order in each group.
      const attention: RunView[] = [];
      const rest: RunView[] = [];
      for (const run of top) (needsUser(run) ? attention : rest).push(run);
      body = renderRows([...attention, ...rest]);
    } else {
      body = html`<run-sections>${renderRows(top)}</run-sections>`;
    }

    return html`
      <div class="tabs">
        <div class="tabs-content">
          <div>${body}</div>
          ${when(view.order.length === 0, () =>
            renderEmptyState({
              icon: ACTION_ICON.tasks,
              title: EMPTY_TASK_LIST.title,
              body: EMPTY_TASK_LIST.body,
              headingTag: 'h3',
            }),
          )}
        </div>
      </div>
    `;
  }
}
