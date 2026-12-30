/**
 * `<retry-notice>`: what happens next on a task whose model call failed, at the
 * end of its conversation. It counts down to a retry the task makes by
 * itself, or offers the person's: Try again, and the settings page that
 * holds what failed (a key, a sign-in, a plan). The transcript's error row
 * says why the call failed.
 */
// Third-party imports
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

// Local imports
import type { ModelFailure, RunView } from '@texra-ai/worldline/schemas';
import { usedUpPlanOf } from '@texra-ai/worldline/schemas';
import { CODING_PLAN_BY_API_PROVIDER } from '@texra/shared/model/codingPlans';
import type { SettingsTarget } from '@texra/shared/settingsView/settingsTarget';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { retryNotice, TRY_AGAIN } from '@ui/copy/modelRetry';
import { TexraElement } from '@ui/litBase';
import { TickerController } from '@ui/litControllers/TickerController';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderNotice } from '@ui/wa/notice';

/** The settings that hold what failed the call; none for a failure of the
 *  provider or the network. */
function settingsOf(failure: ModelFailure): SettingsTarget | undefined {
  // A coding plan's key has its row under Subscriptions.
  const keySettings =
    failure.provider !== undefined &&
    CODING_PLAN_BY_API_PROVIDER.has(failure.provider)
      ? 'models/subscriptions'
      : 'models/keys';
  if (failure.source === 'route')
    return failure.session === undefined ? keySettings : 'models/subscriptions';
  if (usedUpPlanOf(failure) !== undefined) return 'models/subscriptions';
  return failure.quota !== undefined || failure.kind === 'authentication'
    ? keySettings
    : undefined;
}

@customElement('retry-notice')
export class RetryNotice extends TexraElement {
  static override styles = [
    TexraElement.styles,
    css`
      :host {
        display: block;
        min-width: 0;
      }
      .slot {
        padding-block: var(--wa-space-2xs);
      }
      .time {
        font-variant-numeric: tabular-nums;
      }
    `,
  ];

  @property({ attribute: false }) run!: RunView;

  private readonly ticker = new TickerController(this, 1000);

  override render(): TemplateResult | typeof nothing {
    const { run } = this;
    const { retrying, standing } = run;
    const failed = standing.kind === 'waiting' ? standing.failed : undefined;
    // Only a time to count down to starts the clock.
    const timed = retrying !== null || failed?.resendAt !== undefined;
    const notice = retryNotice(run, timed ? this.ticker.now : 0);
    if (notice === undefined) return nothing;
    const settings = failed && settingsOf(failed.failure);
    // prettier-ignore
    const body = html`<span class="time" role="timer" aria-live="off">${notice.text}</span>`;
    return html`<div class="slot">
      ${renderNotice({
        ...notice,
        body,
        actions: run.actions.includes('retry')
          ? html`${
              settings === undefined
                ? nothing
                : renderLabeledActionButton({
                    id: 'retryNoticeSettings',
                    icon: ACTION_ICON.settings,
                    text: 'Model settings',
                    onClick: () =>
                      this.dispatchEvent(
                        SessionUiEvents.host({
                          kind: 'openSettings',
                          target: settings,
                        }),
                      ),
                  })
            }${renderLabeledActionButton({
              id: 'retryNoticeRetry',
              icon: ACTION_ICON.retry,
              text: TRY_AGAIN,
              kind: 'secondary',
              onClick: () =>
                this.dispatchEvent(
                  SessionUiEvents.runtime({ kind: 'run.retry', runId: run.id }),
                ),
            })}`
          : undefined,
      })}
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'retry-notice': RetryNotice;
  }
}
