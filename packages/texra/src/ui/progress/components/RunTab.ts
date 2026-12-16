// One run row of the run list: its title, status glyph, rollup and the
// row actions (expand, and, in the desktop project list, delete). An
// interrupted row says so; its one Resume is on the task's ended line, which
// the row opens. `run-tabs` lays the rows out.
import { Equal, String as Str } from 'effect';
import { getBasename, joinFacts, runNoun } from '@texra-ai/worldline/schemas';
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
import {
  runNoticeText,
  runStatus,
  runStatusLabel,
  runStatusLook,
  type StatusLook,
} from '@ui/copy/runStatus';
import { designTokens } from '@ui/styles';
import {
  buttonStyles,
  focusRingStyles,
  formControlStyles,
} from '@ui/styles/controlStyles';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import { renderActionMenu, type ActionMenuItem } from '@ui/wa/actionMenu';
import type { IconName } from '@ui/wa/iconNames';

// Side-effect imports - register WA components
import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/tooltip/tooltip.js';
import './WorktreeChip';
import { statusMark } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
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
import type { RunView } from '@texra-ai/worldline/schemas';
import { modelConfig } from '@texra-ai/llm';

/** How the row reads: a request anywhere under the run (its own, or a
 *  descendant's) waits on the user, which the row says in the status
 *  table's word for that state; otherwise as the run's status reads. */
function rowStatus(run: RunView): StatusLook & {
  readonly word: string;
  readonly waiting: boolean;
  readonly shown: boolean;
} {
  const status = runStatus(run);
  if (run.approval === 'none')
    return { ...status, waiting: false, shown: status.tone !== 'neutral' };
  const look = runStatusLook('waitingOnUser');
  return {
    word: runStatusLabel('waitingOnUser'),
    ...look,
    waiting: true,
    shown: true,
  };
}

/** The icon a row leads with, and the word a screen reader hears for it. */
interface RunDecorator {
  readonly icon: IconName;
  readonly label: string;
}

const RUN_DECORATORS = Object.freeze({
  task: Object.freeze({ icon: 'cube', label: 'Document task' }),
  chat: Object.freeze({ icon: 'screwdriver-wrench', label: 'Chat' }),
  process: Object.freeze({ icon: 'terminal', label: 'Command' }),
  script: Object.freeze({ icon: 'code', label: 'Script' }),
} as const satisfies Record<string, RunDecorator>);

/** A program's run is a document task; any other agent run is a chat. */
function runDecorator(run: RunView): RunDecorator {
  const kind = run.identity.kind;
  if (kind !== 'agent') return RUN_DECORATORS[kind];
  return RUN_DECORATORS[run.program ? 'task' : 'chat'];
}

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

  // Keep the buttons and their accessible names in every row. Web Awesome
  // 3.16 attaches tooltip listeners when the element connects. Mount the
  // hints and menu items during capture so the anchor sees this first event.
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
    const decorator = projectRail ? undefined : runDecorator(run);
    const notice = runNoticeText(run);
    const status = rowStatus(run);
    const runTitle = run.title;
    // A script's run records a model it never calls, so only an agent's
    // run shows one, as its tooltip does.
    const provider =
      run.identity.kind === 'agent' && run.model !== null
        ? (modelConfig(run.model)?.provider ?? run.model.split('/')[0])
        : undefined;
    const mark = provider && makerIcon(provider);
    const timestamp = relativeTimestamp(
      run.lastTimestamp,
      this.age,
      projectRail ? 'tab-time' : 'last-active',
    );
    const counts = projectRail
      ? { agent: run.rollup.kinds.agent, process: 0, script: 0 }
      : run.rollup.kinds;
    const rollup = projectRail
      ? nestedCountsLabel(counts)
      : nestedRollupLabel(run.rollup);
    const model = run.identity.kind === 'agent' ? run.modelLabel : null;
    const lastSeen = formatRelativeTime(this.age);
    const tooltip = [
      joinFacts([
        run.label,
        `Status: ${status.word}`,
        rollup,
        model && `Model: ${model}`,
        run.workingDirectory &&
          `Worktree: ${getBasename(run.workingDirectory)}`,
      ]),
      run.title !== run.label && run.title,
      notice,
      lastSeen && `Last activity ${lastSeen}`,
    ]
      .filter(Boolean)
      .join('\n');
    const noun = runNoun(run);
    const metaAgentName =
      run.identity.kind === 'agent' && run.description ? run.label : undefined;
    // The rail keeps the rollup in the tooltip. A tree row shows the
    // counts when its children are collapsed.
    const showRollup = !projectRail && rollup !== '' && !this.expanded;
    const canRename = run.actions.includes('rename');
    const canDelete = projectRail && run.actions.includes('delete');
    const menuItems: ActionMenuItem[] = [];
    if (details && canRename) {
      menuItems.push({
        icon: ACTION_ICON.rename,
        label: TASK_ACTIONS.rename,
        focusesOwn: true,
        activate: () => this.startRename(),
      });
    }
    if (details && canDelete) {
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
        @wa-show=${reveal}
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
        ${
          this.expandable
            ? renderIconActionButton({
                id: 'run-tab-expand-button',
                className: 'tab-expand',
                label: this.expanded
                  ? NESTED_AGENT.collapseAction
                  : nestedCountsLabel(counts),
                expanded: this.expanded,
                onClick: () =>
                  this.dispatchEvent(
                    SessionUiEvents.surface({
                      kind: 'expand',
                      runId: run.id,
                      expanded: !this.expanded,
                    }),
                  ),
              })
            : nothing
        }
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
                    ? waIcon('chevron-right', {
                        className: 'nested-run-icon mirror-in-rtl',
                      })
                    : nothing
                }${runTitle}</span
              >
              ${
                mark
                  ? waIcon(mark, {
                      className: 'tab-maker',
                      title: run.modelLabel ?? undefined,
                    })
                  : nothing
              }
              ${projectRail ? timestamp : nothing}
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
                      ${
                        metaAgentName
                          ? html`<span class="agent-name"
                              >${metaAgentName}</span
                            >`
                          : nothing
                      }
                      ${
                        run.workingDirectory
                          ? html`<worktree-chip
                              .path=${run.workingDirectory}
                            ></worktree-chip>`
                          : nothing
                      }
                      ${timestamp}
                      <span class="model">${model}</span>
                      ${waIcon(decorator.icon, { id: 'run-tab-kind', className: 'run-kind' })}
                    </div>
                    ${notice ? html`<div class="tab-detail tone-warning">${notice}</div>` : nothing}`
                : nothing
            }
          </button>
          ${details && !this.renaming ? html`<wa-tooltip for="run-tab-anchor" placement="right" distance="64">${tooltip}</wa-tooltip>` : nothing}
          ${details && status.shown ? html`<wa-tooltip for="run-tab-status">${status.word}</wa-tooltip>` : nothing}
        </div>
        ${
          // Always in the row, so a list that puts the status first has a
          // lane every title lines up after; empty for a run with nothing
          // to say.
          // prettier-ignore
          html`<span id="run-tab-status" class="tab-status" role=${status.shown ? 'img' : 'none'} aria-label=${status.shown ? status.word : nothing}>${status.shown ? html`${statusMark(status, 'tab-status-icon')}${!projectRail && status.waiting ? html`<span class="tab-status-label">${status.word}</span>` : nothing}` : nothing}</span>`
        }
        ${details && decorator ? html`<wa-tooltip for="run-tab-kind">${decorator.label}</wa-tooltip>` : nothing}
        ${
          canRename || canDelete
            ? renderActionMenu({
                trigger: {
                  id: 'run-tab-actions',
                  icon: ACTION_ICON.more,
                  label: `Actions for ${noun} ${runTitle}`,
                  tooltip: `${Str.capitalize(noun)} actions`,
                },
                items: menuItems,
                className: 'tab-actions',
              })
            : nothing
        }
      </div>
    `;
  }
}
