/**
 * What every run kind's content shares: the run, the view, the
 * surface, and the host snapshot as properties, the request dock filtered
 * to this run, the transcript, the usage footer, and the line that stands
 * where the composer would for a run that takes no follow-up.
 */
import { html, LitElement, nothing, type TemplateResult } from 'lit';
import { property } from 'lit/decorators.js';
import { keyed } from 'lit/directives/keyed.js';
import { styleMap } from 'lit/directives/style-map.js';

import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import type { Surface } from '@texra/shared/session/surface';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { runNoticeText, runStatus } from '@ui/copy/runStatus';
import { runViewOf, runNoun } from '@texra-ai/worldline/schemas';
import { TASK_ACTIONS } from '@ui/copy/nestedRuns';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import type {
  PendingRequest,
  RunView,
  SessionView,
} from '@texra-ai/worldline/schemas';
import type { ForkFromHere } from './UserMessage';
import './RequestPanels';
import './StageList';
import './UsagePanel';

export abstract class BaseRunContent extends LitElement {
  /** `<run-conversation>` sets all four; the app renders a conversation
   *  only for a selected run once the first snapshot is in
   *  (`ProgressApp.render`), so there is no null case here. */
  @property({ attribute: false }) run!: RunView;
  @property({ attribute: false }) view!: SessionView;
  @property({ attribute: false }) surface!: Surface;
  @property({ attribute: false }) host!: HostSnapshot;

  /** The pending requests this run has open, in the session view's request order:
   *  oldest first, the newest last. */
  protected get runRequests(): readonly PendingRequest[] {
    const runId = this.run.id;
    return this.view.requests.filter((request) => request.runId === runId);
  }

  protected renderApprovalDock(): TemplateResult | typeof nothing {
    const requests = this.runRequests;
    if (requests.length === 0) return nothing;
    return html`
      <div class="conversation-column conversation-approval-dock">
        <request-panels
          .requests=${requests}
          .surface=${this.surface}
          .run=${this.run}
        ></request-panels>
      </div>
    `;
  }

  protected renderLog(): TemplateResult {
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
        this.run.id,
        html`<stage-list
          .run=${this.run}
          .view=${this.view}
          .surface=${this.surface}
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
  protected renderEndedLine(run: RunView): TemplateResult {
    if (this.host.observed.includes(run.id))
      return html`<div class="conversation-ended" role="status">
        This task is open in another TeXRA window or terminal. Close it there to
        continue here.
      </div>`;
    const request = (kind: 'resume') => () =>
      this.dispatchEvent(SessionUiEvents.host({ kind, runId: run.id }));
    let explanation = `${runStatus(run).word}.`;
    if (run.holder === 'here')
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
        // The task's one Resume (an interrupted task, a workflow from its
        // saved outputs, a stopped background script: `runActions`).
        run.actions.includes('resume')
          ? renderLabeledActionButton({
              id: 'resumeRunBtn',
              icon: 'forward-step',
              text: 'Resume',
              kind: 'primary',
              onClick: request('resume'),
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
  protected renderForkedFrom(run: RunView): TemplateResult | typeof nothing {
    const source = run.forkedFrom;
    if (source === null) return nothing;
    return html`<p class="forked-from-line">
      ${waIcon(ACTION_ICON.fork)}
      ${TASK_ACTIONS.forkedFromRun(runViewOf(this.view, source.id))} (step
      ${source.at}).
    </p>`;
  }

  protected renderUsagePanel(run: RunView): TemplateResult {
    return html`<usage-panel
      .usage=${run.treeUsage}
      .ownUsage=${run.usage}
      .contextState=${run.context}
    ></usage-panel>`;
  }
}
