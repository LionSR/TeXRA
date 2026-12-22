// Third-party imports
import { HashMap, Iterable } from 'effect';
import {
  css,
  html,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { guard } from 'lit/directives/guard.js';
import { repeat } from 'lit/directives/repeat.js';
import { when } from 'lit/directives/when.js';

// Local imports
import {
  runExpanded,
  isRunUnseen,
  type Surface,
} from '@texra/shared/session/surface';
import { desktopChildren } from '@ui/progress/desktopActivity';
import { TickerController } from '@ui/litControllers/TickerController';
import { ageOf } from '@ui/copy/format';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { EMPTY_TASK_LIST } from '@ui/copy/nestedRuns';
import { RUN_LIST_SECTIONS, runSection } from '@ui/copy/runStatus';
import { isAtWork } from '@ui/copy/taskHistory';
import { overlineDeclarations } from '@ui/styles/commonViewStyles';
import { toneStyles } from '@ui/styles/toneStyles';
import { TexraElement } from '@ui/litBase';

import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderEmptyState } from '@ui/wa/emptyState';
import { matchesQuery } from '@ui/wa/listInteraction';
import { runTabsContainerStyles } from './RunTabsContainer.styles';
import { RunTab } from './RunTab';
import {
  ancestorRuns,
  runViewOf,
  needsUser,
  topRuns,
  type SessionListing,
  type RunView,
  type RunId,
} from '@texra-ai/worldline/schemas';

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

  /** After a deletion, focus follows the visible order of the sections. */
  orderedTabs(): RunTab[] {
    const roots = [...this.renderRoot.querySelectorAll('slot')].flatMap(
      (slot) => slot.assignedElements(),
    );
    return roots.flatMap((root) => [
      ...root.querySelectorAll<RunTab>('run-tab'),
    ]);
  }

  private countRows(event: Event): void {
    const slot = event.currentTarget as HTMLSlotElement;
    this.counts.set(slot.name, slot.assignedElements().length);
    this.requestUpdate();
  }

  override render() {
    const sections = RUN_LIST_SECTIONS.map(({ section, word, tone }) => {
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
    // Without headings, tasks that need attention come first, then the ones
    // at work, so neither sinks below finished tasks in a long list.
    return html`${sections}<slot name="attention"></slot
      ><slot name="active"></slot><slot></slot>`;
  }
}

/** Where a list without headings puts a task; a finished one has no slot. */
function unsectionedSlot(run: RunView): 'attention' | 'active' | undefined {
  if (needsUser(run)) return 'attention';
  return runSection(run) === 'running' || run.rollup.running > 0
    ? 'active'
    : undefined;
}

/** Recent tasks a project lists before "Show more", so one project's history
 *  does not push the next project off the rail. */
const RECENT_SHOWN = 8;

@customElement('run-tabs')
export class RunTabs extends TexraElement {
  static override styles = [TexraElement.styles, runTabsContainerStyles];

  @property({
    attribute: false,
    hasChanged: (next: SessionListing, previous?: SessionListing) =>
      next.runs !== previous?.runs || next.order !== previous?.order,
  })
  view!: SessionListing;
  @property({ attribute: false }) runs!: Surface['runs'];
  @property({ attribute: false }) selected: RunId | null = null;
  @property() search = '';
  /** Only top-level rows, no tree, for the Active-now strip. */
  @property({ type: Boolean }) topLevelOnly = false;
  /** Streams that need the user or are still running; `recent` is left
   *  out. */
  @property({ type: Boolean }) activeOnly = false;
  /** Group headings (Waiting for input, Running, Interrupted, Recent). */
  @property({ type: Boolean }) sections = false;
  /** The desktop project list shows conversations and offers Delete. */
  @property({ type: Boolean }) projectRail = false;

  @state() private showAll = false;

  private readonly ticker = new TickerController(this, 30_000);

  @query('run-sections') private groups!: RunSections;
  private deletedRow?: number;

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
      this.deletedRow = this.groups.orderedTabs().indexOf(focused);
  }

  protected override updated(): void {
    if (this.deletedRow === undefined) return;
    const rows = this.groups.orderedTabs();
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

  private *listedChildren(run: RunView): Generator<RunView, void> {
    if (this.topLevelOnly) return;
    if (this.projectRail) {
      for (const child of desktopChildren(this.view, run))
        if (child.identity.kind === 'agent') yield child;
      return;
    }
    for (const id of run.childIds) {
      const child = HashMap.getUnsafe(this.view.runs, id);
      if (child.identity.kind !== 'process') yield child;
    }
  }

  private renderNode(run: RunView): TemplateResult {
    // A collapsed branch needs only the first visible child for its
    // chevron. If expanded, let Lit consume the rest in order.
    const children = this.listedChildren(run);
    const first = children.next();
    const expandable = !first.done;
    const expanded = expandable && runExpanded(this, run);
    const active = run.id === this.selected;
    const unseen = isRunUnseen(this, run);
    const age = ageOf(run.lastTimestamp, this.ticker.now);

    // Guard just this row. An expanded child can change independently.
    // The clock changes the row only when its rounded age changes.
    const tab = guard(
      [
        run,
        active,
        unseen,
        expandable,
        expanded,
        this.projectRail,
        ...(age ?? []),
      ],
      () => html`
        <run-tab
          .age=${age}
          .run=${run}
          ?active=${active}
          ?unseen=${unseen}
          ?expandable=${expandable}
          ?expanded=${expanded}
          ?projectRail=${this.projectRail}
        ></run-tab>
      `,
    );
    return html`
      ${tab}
      ${
        expanded
          ? html`<div class="child-runs">
              ${repeat(
                Iterable.prepend(children, first.value),
                (child) => child.id,
                (child) => this.renderNode(child),
              )}
            </div>`
          : nothing
      }
    `;
  }

  override render(): TemplateResult {
    const { view, selected, search } = this;
    // Only the selected row's ancestors can hold it. A collapsed branch
    // still counts, but a branch excluded from this list does not.
    let shown = runViewOf(view, selected);
    if (!this.topLevelOnly && shown) {
      for (const parent of ancestorRuns(view, shown)) {
        if (shown.identity.kind === 'process') break;
        shown = parent;
      }
    }

    let listed = topRuns(view);
    if (this.activeOnly)
      listed = listed.filter((run) => runSection(run) !== 'recent');
    if (search)
      listed = listed.filter((run) => this.matchesSearch(run, search));
    // The task on screen, one with news and one with work or a question open
    // stay in view wherever they stand.
    let recent = 0;
    const preview =
      this.projectRail && !search
        ? listed.filter(
            (run) =>
              needsUser(run) ||
              isAtWork(run) ||
              run.id === shown?.id ||
              isRunUnseen(this, run) ||
              ++recent <= RECENT_SHOWN,
          )
        : listed;
    const more = listed.length - preview.length;
    const rows = repeat(
      this.showAll ? listed : preview,
      (run) => run.id,
      (run) =>
        html`<div
          slot=${this.sections ? runSection(run) : (unsectionedSlot(run) ?? nothing)}
          class=${run.id === shown?.id ? 'run-node holds-shown' : 'run-node'}
        >
          ${this.renderNode(run)}
        </div>`,
    );

    return html`
      <div class="tabs">
        <div class="tabs-content">
          <div><run-sections>${rows}</run-sections></div>
          ${when(more > 0, () =>
            renderLabeledActionButton({
              kind: 'ghost',
              className: 'show-more is-compact',
              text: this.showAll ? 'Show less' : `Show ${more} more`,
              expanded: this.showAll,
              onClick: () => {
                this.showAll = !this.showAll;
              },
            }),
          )}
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
