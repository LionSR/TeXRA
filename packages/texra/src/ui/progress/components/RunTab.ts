// One run row of the run list: its title, status glyph, rollup and the
// actions to expand, rename and, in the desktop project list, delete it.
// An interrupted row opens the task's ended line, which offers Resume.
import { Equal, String as Str } from 'effect';
import { modelConfig } from '@texra-ai/llm';
import {
  getBasename,
  joinFacts,
  runNoun,
  type RunView,
} from '@texra-ai/worldline/schemas';
import { LitElement, html, nothing, type TemplateResult } from 'lit';
import {
  customElement,
  eventOptions,
  property,
  state,
} from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';

// Local imports
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { makerIcon } from '@ui/copy/makerIcons';
import { queuedMessagesCount } from '@ui/copy/queuedMessages';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { runNoticeText, runStatus, runStatusLook } from '@ui/copy/runStatus';
import { designTokens } from '@ui/styles';
import {
  buttonStyles,
  focusRingStyles,
  formControlStyles,
} from '@ui/styles/controlStyles';
import { renderActionMenu, type ActionMenuItem } from '@ui/wa/actionMenu';

import { statusMark } from '@ui/wa/statusIcons';
import { iconGlyph } from '@ui/wa/webAwesomeIcons';
import {
  NESTED_AGENT,
  nestedCountsLabel,
  nestedRollupLabel,
  TASK_ACTIONS,
} from '@ui/copy/nestedRuns';
import { formatRelativeTime, type RelativeTime } from '@ui/copy/format';
import { relativeTimestamp } from '../formatters/timestampUtils';
import { runTabStyles } from './RunTab.styles';
import { renameRunField } from './runRename';

// Side-effect imports - register WA components
import '@awesome.me/webawesome/dist/components/tooltip/tooltip.js';

const RUN_DECORATORS = Object.freeze({
  task: Object.freeze({ icon: 'cube', label: 'Document task' }),
  chat: Object.freeze({ icon: 'screwdriver-wrench', label: 'Chat' }),
  process: Object.freeze({ icon: 'terminal', label: 'Command' }),
  script: Object.freeze({ icon: 'code', label: 'Script' }),
} as const);

/**
 * One run row. Re-renders when its own `.run` ref or a flag changes (the
 * session view replaces a run's value only when that run changes, so rows of
 * untouched runs skip rendering on every update), or when the time
 * in the row or its tooltip changes.
 */
@customElement('run-tab')
export class RunTab extends LitElement {
  static override styles = [
    designTokens,
    buttonStyles,
    focusRingStyles,
    formControlStyles,
    runTabStyles,
  ];

  @property({ attribute: false }) run!: RunView;
  /** The list's clock updates only rows whose rounded time has changed. */
  @property({
    attribute: false,
    hasChanged: (next: RelativeTime, previous: RelativeTime) =>
      !Equal.equals(next, previous),
  })
  age: RelativeTime;
  @property({ type: Boolean }) active = false;
  /** Children are shown beneath this row. */
  @property({ type: Boolean, reflect: true }) expanded = false;
  /** This row has a child list to expand. */
  @property({ type: Boolean }) expandable = false;
  /** Finished since the user last had it on screen. */
  @property({ type: Boolean }) unseen = false;
  /** The desktop's single-line layout keeps details in the tooltip. */
  @property({ type: Boolean }) projectRail = false;
  @state() private renaming = false;
  @state() private interacted = false;
  @state() private menuMounted = false;

  // Replacing a button on focus breaks reverse tabbing. A click (including
  // Enter or Space) is when focus belongs on the menu's first item.
  private async openMenu(event: Event): Promise<void> {
    event.stopPropagation();
    this.menuMounted = true;
    await this.updateComplete;
    // Activate the trigger so Web Awesome dismisses its hint as it opens
    // the menu. A hint over an open menu would consume the first Escape.
    this.renderRoot
      .querySelector<HTMLElement>('wa-button[slot=trigger]')
      ?.click();
  }

  // Web Awesome attaches tooltip listeners when the element connects.
  // Mount the hints during capture so the anchor sees the first event.
  @eventOptions({ capture: true })
  private revealDetails(): void {
    this.interacted = true;
    this.performUpdate();
  }

  private startRename(): void {
    if (!this.run.actions.includes('rename')) return;
    this.renaming = true;
  }

  /** Closing the field hands focus back to the row it replaced. */
  private closeRename(): void {
    this.renaming = false;
    void this.updateComplete.then(() => this.focus());
  }

  /** Focus lands on the row's select button: `run-tabs` hands focus to a
   *  neighbour after deleting the focused row. */
  override focus(options?: FocusOptions): void {
    this.renderRoot
      .querySelector<HTMLElement>('#run-tab-select-button')
      ?.focus(options);
  }

  override render(): TemplateResult {
    const { run, projectRail } = this;
    const reveal = this.interacted ? nothing : this.revealDetails;
    const details = this.active || this.interacted;
    const kind = run.identity.kind;
    const decorator = projectRail
      ? undefined
      : RUN_DECORATORS[
          kind === 'agent' ? (run.program ? 'task' : 'chat') : kind
        ];
    const notice = runNoticeText(run);
    // A request below this task also needs the user's attention.
    const waiting = run.approval !== 'none';
    const status = waiting ? runStatusLook('waitingOnUser') : runStatus(run);
    const showStatus = status.tone !== 'neutral';
    const runTitle = run.title;
    // A script's run records a model it never calls, so only an agent's
    // run shows one, as its tooltip does.
    const provider =
      kind === 'agent' && run.model !== null
        ? (modelConfig(run.model)?.provider ?? run.model.split('/')[0])
        : undefined;
    const mark = provider && makerIcon(provider);
    const rollup = nestedRollupLabel(run.rollup);
    const model = kind === 'agent' ? run.modelLabel : null;
    const lastSeen = formatRelativeTime(this.age);
    const folder =
      run.workingDirectory &&
      (getBasename(run.workingDirectory) || run.workingDirectory);
    const tooltip = [
      joinFacts([
        run.label,
        `Status: ${status.word}`,
        rollup,
        model && `Model: ${model}`,
        folder && `Worktree: ${folder}`,
      ]),
      run.title !== run.label && run.title,
      notice,
      lastSeen && `Last activity ${lastSeen}`,
    ]
      .filter(Boolean)
      .join('\n');
    const noun = runNoun(run);
    const metaAgentName =
      kind === 'agent' && run.description ? run.label : undefined;
    // The rail keeps the rollup in the tooltip. A tree row shows the
    // counts when its children are collapsed.
    const showRollup = !projectRail && rollup !== '' && !this.expanded;
    const canRename = run.actions.includes('rename');
    const canDelete = projectRail && run.actions.includes('delete');
    const trigger = {
      id: 'run-tab-actions',
      icon: ACTION_ICON.more,
      label: `Actions for ${noun} ${runTitle}`,
      tooltip: `${Str.capitalize(noun)} actions`,
    };
    const toggle = this.expandable
      ? {
          id: 'run-tab-expand-button',
          label: this.expanded
            ? NESTED_AGENT.collapseAction
            : nestedCountsLabel(run.rollup.kinds),
          expanded: this.expanded,
        }
      : undefined;
    const button = (control: typeof trigger | typeof toggle) => {
      if (!control) return nothing;
      const menu = 'icon' in control;
      // A tooltip labels its anchor. Keep the button's full accessible
      // name even when its visual hint is shorter.
      const anchor = `${control.id}-anchor`;
      return html`<span
          id=${anchor}
          class=${menu ? 'tab-actions' : 'tab-expand'}
        >
          <button
            id=${control.id}
            type="button"
            class="action-icon-button"
            aria-label=${control.label}
            aria-haspopup=${menu ? 'menu' : nothing}
            aria-expanded=${menu ? 'false' : String(control.expanded)}
            @click=${
              menu
                ? this.openMenu
                : () =>
                    this.dispatchEvent(
                      SessionUiEvents.surface({
                        kind: 'expand',
                        runId: run.id,
                        expanded: !this.expanded,
                      }),
                    )
            }
          >
            ${menu ? iconGlyph(control.icon) : iconGlyph('chevron-right', { className: 'disclosure-chevron' })}
            <span class="action-button-label">${control.label}</span>
          </button></span
        >
        ${details ? html`<wa-tooltip for=${anchor}>${menu ? control.tooltip : control.label}</wa-tooltip>` : nothing}`;
    };
    const menuItems: ActionMenuItem[] = [];
    if (this.menuMounted && canRename) {
      menuItems.push({
        icon: ACTION_ICON.rename,
        label: TASK_ACTIONS.rename,
        focusesOwn: true,
        activate: () => this.startRename(),
      });
    }
    if (this.menuMounted && canDelete) {
      menuItems.push({
        icon: ACTION_ICON.delete,
        label: TASK_ACTIONS.delete(run),
        variant: 'danger',
        activate: () =>
          this.dispatchEvent(
            SessionUiEvents.runtime({ kind: 'run.delete', runId: run.id }),
          ),
      });
    }
    return html`
      <div
        @mouseover=${reveal}
        @focus=${reveal}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key === 'F2' && !this.renaming) {
            event.preventDefault();
            this.startRename();
          }
        }}
        class=${classMap({
          'tab-container': true,
          'is-active': this.active,
          [`tone-${status.tone}`]: true,
          'is-unseen': this.unseen,
        })}
      >
        ${button(toggle)}
        <div id="run-tab-anchor" class="tab-select-tooltip-anchor">
          ${
            this.renaming
              ? renameRunField(this, {
                  runId: run.id,
                  title: runTitle,
                  className: 'tab-rename',
                  onClose: () => this.closeRename(),
                })
              : nothing
          }
          <button
            id="run-tab-select-button"
            class="tab focus-ring-inset"
            data-run=${run.id}
            data-action="select"
            aria-label=${tooltip}
            ?hidden=${this.renaming}
            @click=${() =>
              this.dispatchEvent(
                SessionUiEvents.surface({ kind: 'select', runId: run.id }),
              )}
            @dblclick=${() => this.startRename()}
          >
            <div class="tab-header">
              ${
                this.unseen
                  ? html`<span
                      class="status-indicator tab-unseen"
                      role="img"
                      aria-label="Finished since you last looked"
                    ></span>`
                  : nothing
              }
              <span id="run-tab-title" class="tab-title"
                >${
                  !projectRail && run.parentId
                    ? iconGlyph('chevron-right', {
                        className: 'nested-run-icon mirror-in-rtl',
                      })
                    : nothing
                }${runTitle}</span
              >
              ${
                mark
                  ? iconGlyph(mark, {
                      className: 'tab-maker',
                      title: run.modelLabel ?? undefined,
                    })
                  : nothing
              }
              ${projectRail ? relativeTimestamp(run.lastTimestamp, this.age, 'tab-time') : nothing}
              ${
                showRollup
                  ? html`<span class="tab-rollup">${rollup}</span>`
                  : nothing
              }
              ${
                !projectRail && run.queuedFollowUps.length > 0
                  ? html`<span class="tab-rollup"
                      >${queuedMessagesCount(run.queuedFollowUps.length)}</span
                    >`
                  : nothing
              }
            </div>
            ${
              decorator
                ? html`<div id="run-tab-meta" class="tab-meta">
                      ${metaAgentName ? html`<span class="agent-name">${metaAgentName}</span>` : nothing}
                      ${
                        folder
                          ? html`<span id="worktree-branch" class="worktree">
                              ${iconGlyph('code-branch')}
                              <bdi dir="auto">${folder}</bdi>
                            </span>`
                          : nothing
                      }
                      ${relativeTimestamp(run.lastTimestamp, this.age, 'last-active')}
                      <span class="model">${model}</span>
                      ${iconGlyph(decorator.icon, { id: 'run-tab-kind', className: 'run-kind' })}
                    </div>
                    ${notice ? html`<div class="tab-detail tone-warning">${notice}</div>` : nothing}`
                : nothing
            }
          </button>
          ${details && !this.renaming ? html`<wa-tooltip for="run-tab-anchor" placement="right" distance="64">${tooltip}</wa-tooltip>` : nothing}
          ${details && showStatus ? html`<wa-tooltip for="run-tab-status">${status.word}</wa-tooltip>` : nothing}
        </div>
        ${
          // Always in the row, so a list that puts the status first has a
          // lane every title lines up after; empty for a run with nothing
          // to say.
          // prettier-ignore
          html`<span id="run-tab-status" class="tab-status" role=${showStatus ? 'img' : 'none'} aria-label=${showStatus ? status.word : nothing}>${showStatus ? html`${statusMark(status, 'tab-status-icon')}${!projectRail && waiting ? html`<span class="tab-status-label">${status.word}</span>` : nothing}` : nothing}</span>`
        }
        ${details && decorator && folder ? html`<wa-tooltip for="worktree-branch">Worktree: <bdi dir="auto">${folder}</bdi></wa-tooltip>` : nothing}
        ${details && decorator ? html`<wa-tooltip for="run-tab-kind">${decorator.label}</wa-tooltip>` : nothing}
        ${
          menuItems.length
            ? renderActionMenu({
                trigger,
                items: menuItems,
                className: 'tab-actions',
              })
            : canRename || canDelete
              ? button(trigger)
              : nothing
        }
      </div>
    `;
  }
}
