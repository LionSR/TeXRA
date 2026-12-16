/**
 * `<script-stage>`: the calls one `script` call issued, painted from the
 * shared script-stage model (`scriptStages` in `@texra-ai/worldline/transcript`): the card's
 * summary line, then each section's calls in issue order, one row a call.
 * A call that launched a child is a summary row: its agent, what it last
 * said, its model and cost. It opens its child run; Review opens the run
 * that is asking; "Stop this agent", in a running row's menu, stops the
 * call's child, which the call then answers as `Skipped`. Any other call,
 * a `subagent` call that launched nothing included, is its own tool card, which its host slots in under the call's id: the card is
 * the row, and its disclosure opens the call's output in place. Holds no
 * state: every send is a surface or runtime event.
 */

// Third-party imports
import { joinFacts } from '@texra-ai/worldline/schemas';
import { css, html, LitElement, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { repeat } from 'lit/directives/repeat.js';

// Local imports - shared contracts
import type { Surface } from '@texra/shared/session/surface';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { TALK_TO_AGENT } from '@ui/copy/nestedRuns';
import { requestErrorText } from '@ui/copy/requestErrors';
import { statusGlyph } from '@ui/copy/runStatus';
import {
  SCRIPT_CALL_STATUS_LABEL,
  scriptCallLook,
  scriptCallSummary,
} from '@ui/copy/scriptStage';
import { designTokens } from '@ui/styles';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import { truncateDeclarations } from '@ui/styles/controlStyles';
import { buttonStyles, formControlStyles } from '@ui/styles/controlStyles';
import { toneStyles } from '@ui/styles/toneStyles';
import { isActivationKey } from '@ui/wa/keyActivation';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderActionMenu } from '@ui/wa/actionMenu';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import type {
  ScriptCallView,
  ScriptSectionView,
} from '@texra-ai/worldline/transcript';
import type { RunId } from '@texra-ai/worldline/schemas';

// Side-effect imports - register Web Awesome components
import '@awesome.me/webawesome/dist/components/icon/icon.js';

const scriptStageStyles = css`
  :host {
    display: block;
    min-width: 0;
    container-type: inline-size;
    font-size: var(--font-size-sm);
    color: var(--wa-color-text-normal);
  }

  .section {
    padding: var(--wa-space-xs) var(--wa-space-2xs) var(--wa-space-3xs);
    ${captionDeclarations}
  }

  .summary {
    padding: var(--wa-space-2xs);
    color: var(--color-text-secondary);
    font-variant-numeric: tabular-nums;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--wa-space-xs);
    min-height: 28px;
    min-width: 0;
    padding: 0 var(--wa-space-2xs);
    border-radius: var(--border-radius);
    cursor: pointer;
  }

  .row:hover {
    background: var(--surface-hover);
  }

  .row-icon {
    display: inline-flex;
    flex: 0 0 auto;
    font-size: var(--font-size-xs);
    color: var(--tone-color);
  }

  .row-label {
    flex: 0 1 auto;
    max-width: 60%;
    font-weight: var(--font-weight-medium);
    ${truncateDeclarations}
  }

  .row-open {
    flex: 0 0 auto;
    ${captionDeclarations}
  }

  .row-last,
  .row-meta,
  .row-rejected {
    min-width: 0;
    ${truncateDeclarations}
    color: var(--color-text-secondary);
  }

  /* The last line takes what the facts leave: a zero basis keeps a long
     line from squeezing the facts to nothing. */
  .row-last {
    flex: 1 1 0;
  }

  :is(.row-last, .row-rejected):is(.tone-danger, .tone-warning) {
    color: var(--tone-color);
  }

  .row-meta {
    flex: 0 1 auto;
    min-width: min(8em, 25%);
    max-width: 35%;
    font-size: var(--font-size-xs);
    font-variant-numeric: tabular-nums;
  }

  /* Narrow: the facts drop to their own line under the label. */
  @container (max-width: 480px) {
    .row {
      flex-wrap: wrap;
    }

    .row-meta {
      order: 1;
      flex: 1 0 100%;
      max-width: none;
      box-sizing: border-box;
      padding-left: calc(var(--font-size-xs) + var(--wa-space-xs));
    }
  }

  .row-rejected {
    flex: 0 1 auto;
    font-size: var(--font-size-xs);
  }

  .row-actions {
    display: inline-flex;
    flex: 0 0 auto;
    gap: var(--wa-space-2xs);
  }
`;

@customElement('script-stage')
class ScriptStage extends LitElement {
  static override styles = [
    designTokens,
    buttonStyles,
    formControlStyles,
    toneStyles,
    scriptStageStyles,
  ];

  @property({ attribute: false }) summary!: string;
  @property({ attribute: false }) linkedCalls!: ReadonlySet<string>;
  @property({ attribute: false }) sections!: readonly ScriptSectionView[];
  @property({ attribute: false }) controls!: Surface['runs'];

  private select(runId: RunId): void {
    this.dispatchEvent(SessionUiEvents.surface({ kind: 'select', runId }));
  }

  private renderActions(call: ScriptCallView): TemplateResult | typeof nothing {
    if (call.askingRunId !== undefined) {
      const asking = call.askingRunId;
      return html`<span class="row-actions"
        >${renderLabeledActionButton({
          text: 'Review',
          kind: 'primary',
          onClick: (event) => {
            event.stopPropagation();
            this.select(asking);
          },
        })}</span
      >`;
    }
    const { child } = call;
    if (!call.stoppable || child === undefined) return nothing;
    return html`<span
      class="row-actions"
      @click=${(event: Event) => event.stopPropagation()}
      >${renderActionMenu({
        trigger: {
          id: `more-${child.id}`,
          icon: ACTION_ICON.more,
          label: 'More',
        },
        items: [
          {
            icon: ACTION_ICON.stop,
            label: 'Stop this agent',
            activate: () =>
              this.dispatchEvent(
                SessionUiEvents.runtime({
                  kind: 'run.stop',
                  runId: child.id,
                  createdAt: child.createdAt,
                  reason: 'user',
                }),
              ),
          },
        ],
      })}</span
    >`;
  }

  private renderCall(call: ScriptCallView): TemplateResult {
    if (call.child === undefined || !this.linkedCalls.has(call.id))
      return html`<div role="listitem"><slot name=${call.id}></slot></div>`;
    // A row opens the run that is asking, else its child: for an agent,
    // its conversation, where the composer talks to it.
    const target = call.askingRunId ?? call.child.id;
    const talk = call.talkable;
    const last = scriptCallSummary(call) ?? '';
    const rejected = this.controls.get(call.child.id)?.rejected;
    const look = scriptCallLook(call);
    return html`<div
      class="row tone-${look.tone}"
      role="listitem"
      title=${talk ? TALK_TO_AGENT : nothing}
      data-call-id=${call.id}
      tabindex="0"
      @click=${() => this.select(target)}
      @keydown=${(event: KeyboardEvent) => {
        if (!isActivationKey(event)) return;
        event.preventDefault();
        this.select(target);
      }}
    >
      <span class="row-icon"
        >${waIcon(statusGlyph(look), {
          label: SCRIPT_CALL_STATUS_LABEL[call.status],
        })}</span
      >
      <bdi class="row-label" dir="auto">${call.label}</bdi>
      <span
        class=${classMap({
          'row-last': true,
          'tone-danger': call.detail?.kind === 'error',
        })}
        ><bdi dir="auto">${last}</bdi></span
      >
      ${
        rejected === undefined
          ? nothing
          : html`<span class="row-rejected tone-warning" role="status"
              >${requestErrorText(rejected)}</span
            >`
      }
      ${
        call.facts.length > 0
          ? html`<span class="row-meta">${joinFacts(call.facts)}</span>`
          : nothing
      }
      ${this.renderActions(call)}
      ${waIcon(talk ? 'comments' : 'chevron-right', {
        className: talk ? 'row-open' : 'row-open mirror-in-rtl',
        label: talk ? TALK_TO_AGENT : undefined,
      })}
    </div>`;
  }

  override render(): TemplateResult {
    const { summary, sections } = this;
    return html`${
        summary === '' ? nothing : html`<div class="summary">${summary}</div>`
      }
      <div role="list">
        ${repeat(
          sections,
          (section) => section.title,
          (section) =>
            html`${
              section.title === null
                ? nothing
                : html`<div class="section"><bdi>${section.title}</bdi></div>`
            }${repeat(
              section.calls,
              (call) => call.id,
              (call) => this.renderCall(call),
            )}`,
        )}
      </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'script-stage': ScriptStage;
  }
}
