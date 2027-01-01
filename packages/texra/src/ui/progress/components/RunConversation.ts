/** The command, transcript and available actions for one selected run. */
// Third-party imports
import { computed, SignalWatcher, type Signal } from '@lit-labs/signals';
import {
  html,
  LitElement,
  nothing,
  type PropertyValues,
  type TemplateResult,
} from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { keyed } from 'lit/directives/keyed.js';
import { styleMap } from 'lit/directives/style-map.js';

// Local imports - conversation
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import { withoutPagesUsed } from '@texra/shared/session/livePage';
import type {
  ConversationOrigin,
  SessionSurface,
} from '@ui/progress/sessionSurfaces';
import type { Surface } from '@texra/shared/session/surface';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { pageRow, windowPage, type WindowPage } from '@ui/progress/windowPage';
import { runNoticeText, runStatusLabel } from '@ui/copy/runStatus';
import {
  acceptsFollowUp,
  isHeld,
  isWorking,
  outcomeOf,
  runNoun,
  transcriptOf,
} from '@texra-ai/worldline/schemas';
import { TASK_ACTIONS, TASK_OPEN_ELSEWHERE } from '@ui/copy/nestedRuns';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import {
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import type {
  RunView,
  PendingRequest,
  SessionView,
} from '@texra-ai/worldline/schemas';
import type { ForkFromHere } from './UserMessage';
import { buttonStyles, focusRingStyles } from '@ui/styles/controlStyles';
import '@ui/liveView/LiveView';
import { conversationContentStyles } from './ConversationContent.styles';
import './RetryNotice';
import type { SessionComposer } from './SessionComposer';
import './SessionComposer';
import './RequestPanels';
import './StageList';
import './UsagePanel';

@customElement('run-conversation')
export class RunConversation extends SignalWatcher(LitElement) {
  static override styles = [
    conversationContentStyles,
    buttonStyles,
    focusRingStyles,
  ];

  @property({ attribute: false })
  readJobResult?: SessionSurface['readJobResult'];
  /** The app mounts a conversation only for a selected run, once the
   *  first snapshot is in (`ProgressApp.render`). */
  @property({ attribute: false }) run!: RunView;
  @property({ attribute: false }) origin?: ConversationOrigin;
  @property({ attribute: false }) source?: RunView;
  @property({ attribute: false }) parent?: RunView;
  @property({ attribute: false }) requests!: readonly PendingRequest[];
  @property({ attribute: false }) snapshots!: Signal.State<SessionView | null>;
  @property({ attribute: false }) surface!: Surface;
  @property({ attribute: false }) host!: HostSnapshot;

  /** The page that stands in the conversation's place, and the message the
   *  run is at work on. Signals of their own, so an answer in words streaming
   *  into the transcript renders nothing here. */
  private page = computed((): WindowPage | undefined => undefined);
  private message = computed(() => '');
  /** The person reads the conversation behind the page. */
  @state() private reading = false;
  @query('session-composer') private readonly composer?: SessionComposer;

  protected override willUpdate(changed: PropertyValues<this>): void {
    if (!changed.has('run') && !changed.has('snapshots')) return;
    const { snapshots, run } = this;
    if (changed.get('run')?.id !== run.id) this.reading = false;
    const rows = () => {
      const view = snapshots.get();
      return (view && transcriptOf(view, run.id)?.rows) ?? [];
    };
    const row = computed(() => pageRow(rows(), isWorking(run)));
    this.page = computed(() => windowPage(row.get()));
    this.message = computed(() => {
      const last = rows().findLast(({ kind }) => kind === 'user');
      if (last?.kind !== 'user' || last.sender) return '';
      return withoutPagesUsed(last.text.full).replaceAll(/\s+/g, ' ').trim();
    });
  }

  override render(): TemplateResult {
    const { run, surface, host } = this;
    const page = this.page.get();
    const shown = this.reading ? undefined : page;
    const process = run.identity.kind === 'process';
    const command = process ? run.command?.trim() : undefined;
    const chat = !process && !run.program;
    // A program in progress has no reply line. A blocked one still
    // explains who can continue it, as a chat would.
    const dock = !process && (chat || !isHeld(run) || run.controlledElsewhere);

    return html`
      <div class="conversation-content">
        ${
          command
            ? html`<div class="conversation-column process-command">
                <div
                  class="command-strip focus-ring-inset"
                  role="region"
                  aria-label="Command"
                  tabindex="0"
                >
                  <span class="prompt" aria-hidden="true">$</span>
                  <code class="command" dir="ltr">${command}</code>
                </div>
              </div>`
            : nothing
        }
        ${
          chat && !shown
            ? html`<div class="conversation-column conversation-prelude">
                ${this.renderForkedFrom(run)}
                <slot></slot>
              </div>`
            : nothing
        }
        ${
          // Kept while the conversation is read: the page holds what the
          // person did in it.
          page
            ? keyed(
                page.rowId,
                html`<live-view
                  class="conversation-page"
                  ?fills=${!this.reading}
                  .source=${page.source}
                  .path=${page.path}
                  .alt=${page.alt}
                  .arriving=${page.arriving}
                  @page-left=${() => this.composer?.focus()}
                ></live-view>`,
              )
            : nothing
        }
        ${shown ? nothing : this.renderLog()}
        ${
          process
            ? nothing
            : html`<div class="conversation-column conversation-next">
                <retry-notice .run=${run}></retry-notice>
              </div>`
        }
        ${
          process || shown
            ? nothing
            : html`<div class="conversation-column conversation-epilogue">
                <usage-panel
                  .usage=${run.treeUsage}
                  .ownUsage=${run.usage}
                  .contextState=${run.context}
                ></usage-panel>
              </div>`
        }
        ${
          !process && this.requests.length
            ? html`<div class="conversation-column conversation-approval-dock">
                <request-panels
                  .requests=${this.requests}
                  .drafts=${surface.requestDrafts}
                  .run=${run}
                ></request-panels>
              </div>`
            : nothing
        }
      </div>
      ${
        dock
          ? html`<div
              class=${classMap({
                'conversation-composer-dock': true,
                'is-under-page': shown !== undefined,
              })}
            >
              <div class="conversation-column">
                ${
                  chat && acceptsFollowUp(run)
                    ? keyed(
                        `${run.id}/${run.createdAt}`,
                        html`<session-composer
                          .run=${run}
                          .parent=${this.parent}
                          .snapshots=${this.snapshots}
                          .surface=${surface}
                          .host=${host}
                          .line=${shown && this.lineHint(run)}
                          >${this.renderPageToggle(page)}</session-composer
                        >`,
                      )
                    : [this.renderEndedLine(run), this.renderPageToggle(page)]
                }
              </div>
            </div>`
          : nothing
      }
    `;
  }

  /** What the empty line under a page says: what the run is at work on, once
   *  the person has said it, or what they can do. */
  private lineHint(run: RunView): string {
    if (!isWorking(run)) return 'Point at anything and type a few words';
    const message = this.message.get();
    return message === '' ? 'Working…' : `Working on “${message}”`;
  }

  /** Between the page and the conversation it stands in the place of. */
  private renderPageToggle(
    page: WindowPage | undefined,
  ): TemplateResult | typeof nothing {
    if (!page) return nothing;
    return renderIconActionButton({
      id: 'conversation-page-toggle',
      icon: this.reading ? 'window-maximize' : 'comments',
      label: this.reading ? 'Show the page' : 'Show the conversation',
      onClick: () => {
        this.reading = !this.reading;
      },
    });
  }

  private renderLog(): TemplateResult {
    return html`<div
      class="conversation-log"
      style=${styleMap({
        '--texra-fork-from-here': this.run.actions.includes('fork')
          ? undefined
          : 'none',
      })}
      @fork-from-here=${(event: CustomEvent<ForkFromHere>) => {
        const run = this.run;
        if (!run.actions.includes('fork')) return;
        this.dispatchEvent(
          SessionUiEvents.host({
            kind: 'fork',
            runId: run.id,
            from: event.detail,
          }),
        );
      }}
    >
      ${keyed(
        `${this.run.id}/${this.run.createdAt}`,
        html`<stage-list
          .origin=${this.origin}
          .bot=${this.host.project.bot ? this.host.project.name : undefined}
          .run=${this.run}
          .readJobResult=${this.readJobResult}
          .snapshots=${this.snapshots}
          .controls=${this.surface.runs}
          .tools=${this.host.tools}
        ></stage-list>`,
      )}
    </div>`;
  }

  /**
   * The line in the composer's place for a run that takes no follow-up:
   * why (the session view's detail, else ended or no replies), then what the user
   * can do. A run that resumes has its one Resume here, and a blocked one
   * the fix its detail names; a conversation forks into a new task holding
   * its history (there is no prefilled "new task from this": the composer
   * already starts one). Each is offered only while the run's `actions`
   * holds it.
   */
  private renderEndedLine(run: RunView): TemplateResult {
    if (run.controlledElsewhere)
      // prettier-ignore
      return html`<div class="conversation-ended" role="status">This task is ${TASK_OPEN_ELSEWHERE}. Close it there to continue here.</div>`;
    let explanation = `${runStatusLabel(outcomeOf(run) ?? 'waiting')}.`;
    if (isHeld(run))
      explanation = `You cannot send follow-up messages to this ${runNoun(run)}.`;
    else if (run.actions.includes('resume'))
      explanation += ' Resume to continue.';
    else if (run.actions.includes('fork'))
      explanation += " Fork to continue with this conversation's history.";
    return html`<div class="conversation-ended">
      <span role="status" aria-atomic="true"
        >${runNoticeText(run) ?? explanation}</span
      >
      ${
        // The one Resume of an interrupted conversation.
        run.actions.includes('resume')
          ? renderLabeledActionButton({
              id: 'resumeRunBtn',
              icon: 'forward-step',
              text: 'Resume',
              kind: 'primary',
              onClick: () =>
                this.dispatchEvent(
                  SessionUiEvents.host({ kind: 'resume', runId: run.id }),
                ),
            })
          : nothing
      }
      ${
        run.actions.includes('fork')
          ? renderLabeledActionButton({
              id: 'forkTaskBtn',
              icon: ACTION_ICON.fork,
              text: TASK_ACTIONS.fork,
              kind: 'secondary',
              onClick: () =>
                this.dispatchEvent(
                  SessionUiEvents.host({ kind: 'fork', runId: run.id }),
                ),
            })
          : nothing
      }
    </div>`;
  }

  /** A fork's first line: the task and the point it was cut at, since its
   *  transcript starts empty (the model's view is the source's). */
  private renderForkedFrom(run: RunView): TemplateResult | typeof nothing {
    const source = run.forkedFrom;
    if (source === null) return nothing;
    return html`<p class="forked-from-line">
      ${waIcon(ACTION_ICON.fork)} ${TASK_ACTIONS.forkedFromRun(this.source)}
      (step ${source.at}).
    </p>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'run-conversation': RunConversation;
  }
}
