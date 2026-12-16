import '@awesome.me/webawesome/dist/components/tag/tag.js';
import WaDropdown from '@awesome.me/webawesome/dist/components/dropdown/dropdown.js';
import { HashMap } from 'effect';
import {
  html,
  css,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { repeat } from 'lit/directives/repeat.js';

import {
  isChildRun,
  ancestorRuns,
  runViewOf,
  runBypasses,
} from '@texra-ai/worldline/schemas';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import { formatTaskDiagnostics } from '@ui/copy/taskDiagnostics';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { agentAncestors } from '@ui/progress/desktopActivity';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { CopyButtonController } from '@ui/litControllers/CopyButtonController';
import { runNoticeText, runStatus } from '@ui/copy/runStatus';
import { TASK_ACTIONS } from '@ui/copy/nestedRuns';
import { TexraElement } from '@ui/litBase';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import {
  buttonResetDeclarations,
  truncateDeclarations,
} from '@ui/styles/controlStyles';
import { statusIndicatorStyles } from '@ui/styles/statusIndicatorStyles';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import { renderActionMenu, type ActionMenuItem } from '@ui/wa/actionMenu';
import { statusMark } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import '@ui/progress/components/ToolTimer';
import '@awesome.me/webawesome/dist/components/divider/divider.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/tooltip/tooltip.js';
import '@awesome.me/webawesome/dist/components/badge/badge.js';
import '@awesome.me/webawesome/dist/components/textarea/textarea.js';

import { windowAction } from '../windowAction';
import { renderRunGrantChips, runGrantStyles } from './runGrantChips';
import { renameRunField } from './runRename';
import type {
  SessionListing,
  RunView,
  ApprovalBypassKind,
  RunId,
} from '@texra-ai/worldline/schemas';

/**
 * `<run-header>`: the one header row of a selected run. The
 * shell slots its own controls around it (the Sessions button at `start`,
 * New task at `end`), so a run never shows two rows of chrome: path and
 * title, status, time, an active run grant, Stop, and one menu holding the
 * run's actions, the shell's window items, and last, Delete task.
 */
@customElement('run-header')
export class RunHeader extends TexraElement {
  static override styles = [
    TexraElement.styles,
    statusIndicatorStyles,
    css`
      :host {
        display: block;
        box-sizing: border-box;
        min-width: 0;
        max-width: 100%;
        container-type: inline-size;
      }

      .log-header {
        display: flex;
        align-items: center;
        gap: var(--wa-space-xs);
        min-height: var(--height-header);
        box-sizing: border-box;
        min-width: 0;
        max-width: 100%;
        font-size: var(--font-size-sm);
        color: var(--color-text-secondary);
      }

      #activeRunName {
        flex: 0 1 auto;
        min-width: 6ch;
        margin: 0;
        ${truncateDeclarations}
        color: var(--wa-color-text-normal);
        font-size: var(--font-size);
        font-weight: var(--font-weight-semibold);
        line-height: var(--line-height-heading);
        letter-spacing: var(--letter-spacing-tight);
      }

      .rename-input {
        flex: 1;
        min-width: 6ch;
        margin: 0;
        font-weight: var(--font-weight-semibold);
      }

      /* A quiet chip that goes to a related run: the fork source, or one
         ancestor in the path. */
      .run-chip {
        flex: 0 1 auto;
        min-width: 0;
        padding: var(--wa-space-3xs) var(--wa-space-2xs);
        ${buttonResetDeclarations}
        border-radius: var(--border-radius);
        background: var(--wa-color-neutral-fill-quiet);
        color: var(--color-text-secondary);
      }
      .run-chip:hover {
        color: var(--color-text-link);
      }
      .forked-from {
        ${truncateDeclarations}
        font-size: var(--font-size-xs);
      }

      .status-label,
      tool-timer {
        flex: 0 0 auto;
        white-space: nowrap;
      }
      .header-spacer {
        flex: 1;
        min-width: 0;
      }

      .status-indicator {
        margin: 0 var(--wa-space-3xs);
      }

      /* A working run's mark is a spinner in the dot's place. */
      .status-working {
        display: inline-flex;
        flex-shrink: 0;
        font-size: var(--font-size-xs);
        color: var(--tone-color);
      }

      .menu-status {
        padding: var(--wa-space-2xs) var(--wa-space-s) var(--wa-space-3xs);
        ${captionDeclarations}
        white-space: nowrap;
      }

      /* The ancestors path, root first, capped at 40% of the row; laid out
         in reverse DOM order so an overflow clips the root end and the
         nearest ancestor survives. */
      .ancestors {
        display: flex;
        flex-direction: row-reverse;
        justify-content: flex-start;
        align-items: center;
        gap: var(--wa-space-3xs);
        flex: 0 1 auto;
        max-width: 40%;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
      }
      .ancestor {
        display: inline-flex;
        align-items: center;
        gap: var(--wa-space-3xs);
        font-size: var(--font-size-sm);
      }
      .ancestor-label {
        ${truncateDeclarations}
        min-width: 0;
      }
      .ancestor-separator {
        flex: 0 0 auto;
        ${captionDeclarations}
      }
      /* Keep the status word visible; secondary provenance remains
         available from the menu when the pane is narrow. */
      @container (max-width: 640px) {
        .forked-from {
          display: none;
        }
      }
    `,
    runGrantStyles,
  ];

  // The listing changes the selected run's status, title and actions.
  // A text fragment changes none of them.
  @property({
    attribute: false,
    hasChanged: (next: RunView, previous?: RunView) => next.id !== previous?.id,
  })
  run!: RunView;
  @property({ attribute: false }) view!: SessionListing;
  @property() placement: 'sidebar' | 'editor' | 'embedded' = 'embedded';

  /** The title is a field while the user renames the run. */
  @state() private renaming = false;

  private readonly copyDiagnostics = new CopyButtonController(this);

  /** The open menu's fork destinations, in creation order for each source. */
  @state() private forks?: ReadonlyMap<RunId, readonly RunId[]>;

  protected override willUpdate(changed: PropertyValues<this>): void {
    const previous = changed.get('run');
    if (previous !== undefined && previous.id !== this.run.id)
      this.renaming = false;
    // Only a new root list can change fork destinations. Even a replacement
    // under the same id removes the old root and adds a new one.
    if (
      this.forks &&
      changed.has('view') &&
      changed.get('view')?.order !== this.view.order
    )
      this.forks = this.listForks();
  }

  private listForks() {
    // Every fork starts a root. Keep ids alone so renames use the current titles.
    const forks = new Map<RunId, RunId[]>();
    const { runs, order } = this.view;
    for (let i = order.length - 1; i >= 0; --i) {
      const id = order[i];
      const origin = HashMap.getUnsafe(runs, id).forkedFrom;
      if (!origin) continue;
      const siblings = forks.get(origin.id);
      if (siblings) siblings.push(id);
      else forks.set(origin.id, [id]);
    }
    return forks;
  }

  private menuVisibility(event: Event): void {
    const menu = event.target;
    // The trigger's tooltip and the controls in the shell's slots also bubble.
    if (menu instanceof WaDropdown && menu.getRootNode() === this.renderRoot)
      this.forks = menu.open ? this.listForks() : undefined;
  }

  private renderTitle(run: RunView): TemplateResult {
    if (this.renaming)
      return renameRunField(this, {
        runId: run.id,
        title: run.title,
        className: 'rename-input',
        onClose: () => (this.renaming = false),
      });
    return html`<h1 id="activeRunName" data-run=${run.id}>${run.title}</h1>
      <wa-tooltip for="activeRunName">${run.label}</wa-tooltip>`;
  }

  /** The task this one was forked from, as the view names it. */
  private renderForkedFrom(run: RunView): TemplateResult | typeof nothing {
    const source = run.forkedFrom;
    if (source === null) return nothing;
    const from = runViewOf(this.view, source.id);
    const label = TASK_ACTIONS.forkedFromRun(from);
    return html`<button
      type="button"
      class="run-chip forked-from"
      title=${label}
      ?disabled=${from === undefined}
      @click=${() => this.navigateTo(source.id)}
    >
      ${waIcon(ACTION_ICON.fork)} ${label}
    </button>`;
  }

  /** Revoke one run grant; granting is the approval card's. */
  private revokeGrant(run: RunView, bypass: ApprovalBypassKind): void {
    this.dispatchEvent(
      SessionUiEvents.runtime({
        kind: 'policy.set',
        change: { field: 'bypass', runId: run.id, bypass, enabled: false },
      }),
    );
  }

  override render(): TemplateResult {
    const run = this.run;
    const status = runStatus(run);
    // The header offers exactly what the session view's `actions` licenses.
    const canStop = run.actions.includes('stop');
    const canGrant = run.actions.includes('grant');

    return html`
      <div
        class="log-header"
        @wa-show=${this.menuVisibility}
        @wa-after-hide=${this.menuVisibility}
      >
        <slot name="start"></slot>
        ${this.renderAncestors(run)} ${this.renderTitle(run)}
        ${this.renderForkedFrom(run)}
        <span
          id="statusIndicator"
          role="img"
          aria-label=${status.word}
          class=${classMap({
            'status-indicator': status.tone !== 'running',
            'status-working': status.tone === 'running',
            [`tone-${status.tone}`]: true,
          })}
          >${status.tone === 'running' ? statusMark(status) : nothing}</span
        >
        <wa-tooltip for="statusIndicator">
          ${runNoticeText(run) ?? status.word}
        </wa-tooltip>
        <span class="status-label" aria-hidden="true">${status.word}</span>
        ${this.renderRunElapsed(run)}
        <span class="header-spacer"></span>
        ${
          canGrant
            ? renderRunGrantChips(runBypasses(this.view, run.id), (kind) =>
                this.revokeGrant(run, kind),
              )
            : nothing
        }
        ${
          canStop
            ? renderIconActionButton({
                id: 'stopStreamBtn',
                icon: ACTION_ICON.stop,
                label: 'Stop',
                onClick: () =>
                  this.dispatchEvent(
                    SessionUiEvents.runtime({
                      kind: 'run.stop',
                      runId: run.id,
                      createdAt: run.createdAt,
                      reason: 'user',
                    }),
                  ),
              })
            : nothing
        }
        <slot name="end"></slot>
        ${renderActionMenu({
          trigger: {
            id: 'headerMoreButton',
            icon: ACTION_ICON.more,
            label: 'Task actions',
          },
          items: this.forks
            ? this.menuItems(run, this.forks.get(run.id) ?? [])
            : [],
          header: html`<div class="menu-status">${status.word}</div>`,
        })}
      </div>
    `;
  }

  private menuItems(run: RunView, forks: readonly RunId[]): ActionMenuItem[] {
    const { actions, id: runId } = run;
    const items: ActionMenuItem[] = [];
    const host = (command: HostCommand) => () =>
      this.dispatchEvent(SessionUiEvents.host(command));
    if (this.placement !== 'embedded' && actions.includes('rename'))
      items.push({
        icon: ACTION_ICON.rename,
        label: TASK_ACTIONS.rename,
        focusesOwn: true,
        activate: () => (this.renaming = true),
      });
    if (actions.includes('fork'))
      items.push({
        icon: ACTION_ICON.fork,
        label: TASK_ACTIONS.fork,
        activate: host({ kind: 'fork', runId }),
      });
    for (const id of forks)
      items.push({
        icon: ACTION_ICON.fork,
        label: TASK_ACTIONS.openFork(
          HashMap.getUnsafe(this.view.runs, id).title,
        ),
        activate: () => this.navigateTo(id),
      });
    if (actions.includes('compact'))
      items.push({
        icon: 'compress',
        label: 'Compact conversation',
        activate: () =>
          this.dispatchEvent(
            SessionUiEvents.runtime({ kind: 'run.compact', runId }),
          ),
      });
    if (actions.includes('runAgain'))
      items.push({
        icon: 'play',
        label: 'Run again…',
        activate: host({ kind: 'runAgain', runId }),
      });
    if (actions.includes('openRunStorage'))
      items.push({
        icon: ACTION_ICON.openExternal,
        label: TASK_ACTIONS.openFolder,
        activate: host({ kind: 'openRunStorage', runId }),
      });
    if (actions.includes('export'))
      items.push({
        icon: ACTION_ICON.export,
        label: 'Export conversation…',
        activate: host({ kind: 'exportTranscript', runId }),
      });
    if (actions.includes('copy'))
      items.push({
        icon: this.copyDiagnostics.copied ? 'check' : ACTION_ICON.copy,
        label: TASK_ACTIONS.copyDiagnostics,
        activate: () =>
          void this.copyDiagnostics.copy(formatTaskDiagnostics(run)),
      });
    if (this.placement !== 'embedded')
      items.push(windowAction(this.placement, this));
    if (actions.includes('delete'))
      items.push({
        icon: ACTION_ICON.delete,
        label: TASK_ACTIONS.delete(run),
        variant: 'danger',
        dividerBefore: items.length > 0,
        activate: () =>
          this.dispatchEvent(
            SessionUiEvents.runtime({
              kind: 'run.delete',
              runId,
              createdAt: run.createdAt,
            }),
          ),
      });
    return items;
  }

  private renderRunElapsed(run: RunView): TemplateResult | typeof nothing {
    // The session view keeps a start only while the run works: no clock
    // otherwise.
    if (run.runStartedAt === null) return nothing;
    return html`<tool-timer .startTime=${run.runStartedAt}></tool-timer>`;
  }

  /** The path to this conversation, with a link to each ancestor.
   *  Desktop skips intermediate scripts and commands. Laid out nearest-first in the DOM (see the styles). */
  private renderAncestors(run: RunView): TemplateResult | typeof nothing {
    if (!isChildRun(run)) return nothing;
    const parents =
      this.placement === 'embedded'
        ? [...agentAncestors(this.view, run)]
        : ancestorRuns(this.view, run);
    if (Array.isArray(parents) && parents.length === 0) return nothing;
    return html`
      <nav class="ancestors" aria-label=${TASK_ACTIONS.ancestors}>
        ${repeat(
          parents,
          (ancestor) => ancestor.id,
          (ancestor) => html`
            <span class="ancestor-separator" aria-hidden="true"
              >${waIcon('chevron-right', { className: 'mirror-in-rtl' })}</span
            >
            <button
              type="button"
              class="run-chip ancestor"
              aria-label=${`Go to ${ancestor.label}`}
              title=${`Go to ${ancestor.label}`}
              @click=${() => this.navigateTo(ancestor.id)}
            >
              <span class="ancestor-label">${ancestor.label}</span>
            </button>
          `,
        )}
      </nav>
    `;
  }

  private navigateTo(runId: RunId): void {
    this.dispatchEvent(SessionUiEvents.surface({ kind: 'select', runId }));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'run-header': RunHeader;
  }
}
