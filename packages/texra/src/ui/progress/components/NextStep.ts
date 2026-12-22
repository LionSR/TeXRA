/**
 * `<next-step>`: what happens next on a task whose model call failed, at the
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
import type { SettingsTarget } from '@texra/shared/settingsView/settingsTarget';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { nextStep, TRY_AGAIN } from '@ui/copy/modelRetry';
import { TexraElement } from '@ui/litBase';
import { TickerController } from '@ui/litControllers/TickerController';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderNotice } from '@ui/wa/notice';

/** The settings that hold what failed the call; none for a failure of the
 *  provider or the network. */
function settingsOf(failure: ModelFailure): SettingsTarget | undefined {
  if (failure.source === 'route')
    return failure.session === undefined
      ? 'models/keys'
      : 'models/subscriptions';
  if (usedUpPlanOf(failure) !== undefined) return 'models/subscriptions';
  return failure.quota !== undefined || failure.kind === 'authentication'
    ? 'models/keys'
    : undefined;
}

@customElement('next-step')
export class NextStep extends TexraElement {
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
    const next = nextStep(run, timed ? this.ticker.now : 0);
    if (next === undefined) return nothing;
    const settings = failed && settingsOf(failed.failure);
    // prettier-ignore
    const body = html`<span class="time" role="timer" aria-live="off">${next.text}</span>`;
    return html`<div class="slot">
      ${renderNotice({
        ...next,
        body,
        actions: run.actions.includes('retry')
          ? html`${
              settings === undefined
                ? nothing
                : renderLabeledActionButton({
                    id: 'nextStepSettings',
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
              id: 'nextStepRetry',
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
    'next-step': NextStep;
  }
}
