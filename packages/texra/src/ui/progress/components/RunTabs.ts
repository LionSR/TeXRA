// Third-party imports
import { HashMap } from 'effect';
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { repeat } from 'lit/directives/repeat.js';
import { when } from 'lit/directives/when.js';

// Local imports
import {
  runExpanded,
  sameTaskList,
  shownRun,
  isRunUnseen,
  type Surface,
} from '@texra/shared/session/surface';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { EMPTY_TASK_LIST } from '@ui/copy/nestedRuns';
import {
  runListSections,
  runSectionTone,
  runSection,
} from '@ui/copy/runStatus';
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
import { getComposedPathElement } from './composedPath';
import { RunTab } from './RunTab';
import {
  sameRunListing,
  runViewOf,
  needsUser,
  type SessionView,
  type RunView,
  type RunId,
  childRuns,
  topRuns,
} from '@texra-ai/worldline/schemas';

// =============================================================================
// RunTabs: the list
// =============================================================================

@customElement('run-tabs')
export class RunTabs extends TexraElement {
  static override styles = [
    TexraElement.styles,
    layoutStyles,
    runTabsContainerStyles,
    toneStyles,
    css`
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

  @property({
    attribute: false,
    hasChanged: (next: SessionView, previous?: SessionView) =>
      !previous || !sameRunListing(next, previous),
  })
  view!: SessionView;
  @property({
    attribute: false,
    hasChanged: (next: Surface, previous?: Surface) =>
      !previous || !sameTaskList(next, previous),
  })
  surface!: Surface;
  /** Only top-level rows, no tree: the Active-now strip and the desktop
   *  rail. */
  @property({ type: Boolean }) topLevelOnly = false;
  /** Streams that need the user or are still running; `recent` is left
   *  out. */
  @property({ type: Boolean }) activeOnly = false;
  /** Group headings (Running, Waiting for input, Interrupted, Recent). */
  @property({ type: Boolean }) sections = false;
  /** The desktop project list offers Delete and keeps finished scripts in Activity. */
  @property({ type: Boolean }) projectRail = false;

  /** The row to focus once the deleted row, which held focus, is gone. */
  private focusAfterDelete: { runId: RunId; next: RunTab | undefined } | null =
    null;

  /** Focus moves on once the deleted row leaves the view; a delete that
   *  ended with the row still there (the surface shows its rejection)
   *  keeps focus where it is. */
  protected override updated(): void {
    const pending = this.focusAfterDelete;
    if (pending === null) return;
    if (HashMap.has(this.view.runs, pending.runId)) {
      const ended =
        !this.surface.deleting.has(pending.runId) &&
        this.surface.runs.get(pending.runId)?.rejected !== undefined;
      if (ended) this.focusAfterDelete = null;
      return;
    }
    this.focusAfterDelete = null;
    if (pending.next?.isConnected) pending.next.focus();
  }

  /** The surfaces send nothing while this run's delete is in flight. */
  private deleteRun(tab: RunTab, runId: RunId): void {
    if (this.surface.deleting.has(runId)) return;
    if (tab.matches(':focus-within')) {
      const rows = [...this.renderRoot.querySelectorAll<RunTab>('run-tab')];
      const at = rows.indexOf(tab);
      this.focusAfterDelete = { runId, next: rows[at + 1] ?? rows[at - 1] };
    }
    this.dispatchEvent(SessionUiEvents.runtime({ kind: 'run.delete', runId }));
  }

  /** A run is listed when it or any run under it matches the filter. */
  private matchesSearch(run: RunView, query: string): boolean {
    return (
      matchesQuery(`${run.label} ${run.title}`, query) ||
      childRuns(this.view, run).some((child) =>
        this.matchesSearch(child, query),
      )
    );
  }

  // Finished scripts live in Activity. A child they started may still
  // need attention, so keep its row under the nearest visible task.
  private listedChildren(run: RunView): RunView[] {
    return childRuns(this.view, run).flatMap((child) => {
      if (child.identity.kind === 'process') return [];
      if (
        this.projectRail &&
        child.identity.kind === 'script' &&
        child.outcome !== null
      )
        return this.listedChildren(child);
      return [child];
    });
  }

  private renderNode(run: RunView, selected: RunId | null): TemplateResult {
    const children = this.topLevelOnly ? [] : this.listedChildren(run);
    const expandable = children.length > 0;
    const expanded = expandable && runExpanded(this.surface, run);
    return html`
      <run-tab
        .run=${run}
        ?active=${run.id === selected}
        ?unseen=${isRunUnseen(this.surface, run)}
        ?expandable=${expandable}
        ?expanded=${expanded}
        ?removable=${this.projectRail && run.actions.includes('delete')}
      ></run-tab>
      ${
        expanded
          ? html`<div class="child-runs">
              ${repeat(
                children,
                (child) => child.id,
                (child) => this.renderNode(child, selected),
              )}
            </div>`
          : nothing
      }
    `;
  }

  /** Each top-level run and its tree in one box, marked when it holds the
   *  run on screen, so a list can draw that task as one card. */
  private renderRows(
    runs: readonly RunView[],
    selected: RunId | null,
  ): TemplateResult {
    // Only the selected row's ancestors can hold it. A collapsed branch
    // still counts, but a branch excluded from this list does not.
    let shown = runViewOf(this.view, selected);
    if (!this.topLevelOnly && shown) {
      for (const { id } of shown.ancestors.toReversed()) {
        if (!shown || shown.identity.kind === 'process') break;
        shown = runViewOf(this.view, id);
      }
    }
    return html`${repeat(
      runs,
      (run) => run.id,
      (run) =>
        html`<div
          class=${classMap({
            'run-node': true,
            'holds-shown': run.id === shown?.id,
          })}
        >
          ${this.renderNode(run, selected)}
        </div>`,
    )}`;
  }

  override render(): TemplateResult {
    const view = this.view;
    const surface = this.surface;
    const selected = shownRun(surface);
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
      body = this.renderRows([...attention, ...rest], selected);
    } else {
      body = html`${runListSections(top).map(
        ({ section, label, runs }) =>
          html`<div class="group-heading tone-${runSectionTone(section)}">
              <span>${label}</span>
              <span class="group-count">${runs.length}</span>
            </div>
            ${this.renderRows(runs, selected)}`,
      )}`;
    }

    return html`
      <div class="tabs">
        <div class="tabs-content">
          <div
            @run-row-delete=${(event: Event) => {
              const tab = getComposedPathElement(event, 'run-tab', RunTab);
              if (tab && this.projectRail && tab.run.actions.includes('delete'))
                this.deleteRun(tab, tab.run.id);
            }}
          >
            ${body}
          </div>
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
