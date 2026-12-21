/**
 * `<script-stage>`: the calls one `script` call issued, painted from the
 * shared script-stage model (`scriptStages` in `@texra-ai/worldline/transcript`): the card's
 * summary line, then each section's calls in issue order, one row a call.
 * Every call reads as one row: its status, label, last line and facts. A call
 * that launched a child opens it; a call with a tool result keeps a
 * disclosure that renders the result when first opened. Review opens the
 * run that is asking; "Stop this agent", in a running row's menu, stops the
 * call's child, which the call then answers as `Skipped`. Holds no state:
 * every send is a surface or runtime event.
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
import {
  captionDeclarations,
  overlineDeclarations,
} from '@ui/styles/commonViewStyles';
import { truncateDeclarations } from '@ui/styles/controlStyles';
import {
  buildDetailsCard,
  formatRenderError,
} from '../formatters/htmlBuilders';
import { toolCardStyles } from '../styles/logStyles';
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
import '@awesome.me/webawesome/dist/components/details/details.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';

const scriptStageStyles = css`
  :host {
    display: block;
    min-width: 0;
    container-type: inline-size;
    font-size: var(--font-size);
    color: var(--wa-color-text-normal);
  }

  /* A group heading, as the task list's are. */
  .section {
    padding: var(--wa-space-xs) var(--wa-space-2xs) var(--wa-space-3xs);
    ${overlineDeclarations}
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
    width: 100%;
    min-height: var(--height-control-compact);
    min-width: 0;
    padding: 0 var(--wa-space-2xs);
    border-radius: var(--border-radius);
  }

  wa-details.call-details::part(base) {
    background: transparent;
    border: none;
    border-radius: 0;
  }

  wa-details.call-details::part(header) {
    padding: 0;
    gap: var(--wa-space-2xs);
  }

  wa-details.call-details::part(content) {
    padding-inline-start: var(--wa-space-xs);
  }

  .row.is-linked {
    cursor: pointer;
  }

  .row.is-linked:hover {
    background: var(--surface-hover);
  }

  .row-icon {
    display: inline-flex;
    flex: 0 0 auto;
    font-size: var(--font-size-caption);
    color: var(--tone-color);
  }

  .row-label {
    flex: 0 1 auto;
    font-weight: var(--font-weight-normal);
    ${truncateDeclarations}
  }

  .is-linked .row-label {
    max-width: 60%;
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
    font-size: var(--font-size-caption);
    font-variant-numeric: tabular-nums;
  }

  /* A linked child can put its facts below the label in a narrow pane.
     A command keeps its single line, with the full text in the body. */
  @container (max-width: 480px) {
    .row.is-linked {
      flex-wrap: wrap;
    }

    .is-linked .row-meta {
      order: 1;
      flex: 1 0 100%;
      max-width: none;
      box-sizing: border-box;
      padding-left: calc(var(--font-size-caption) + var(--wa-space-xs));
    }
  }

  .row-rejected {
    flex: 0 1 auto;
    font-size: var(--font-size-caption);
  }

  .row-actions {
    display: inline-flex;
    flex: 0 0 auto;
    gap: var(--wa-space-2xs);
  }
`;

@customElement('script-stage')
class ScriptStage extends LitElement {
  static override styles = [designTokens, ...toolCardStyles, scriptStageStyles];

  @property({ attribute: false }) summary!: string;
  @property({ attribute: false }) bodies!: ReadonlyMap<
    string,
    () => TemplateResult
  >;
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
            activate: () => this.dispatchEvent(SessionUiEvents.stopTask(child)),
          },
        ],
      })}</span
    >`;
  }

  private renderCall(call: ScriptCallView): TemplateResult {
    const body = this.bodies.get(call.id);
    const { child } = call;
    const last = scriptCallSummary(call) ?? '';
    const rejected = child && this.controls.get(child.id)?.rejected;
    const look = scriptCallLook(call);
    const content = html`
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
    `;
    if (body !== undefined) {
      return html`<div role="listitem" data-call-id=${call.id}>
        ${buildDetailsCard({
          summary: html`<div slot="summary" class="row tone-${look.tone}">
            ${content}
          </div>`,
          body,
          classes: { 'call-details': true },
        })}
      </div>`;
    }
    if (!child)
      return formatRenderError('script call', `Missing result for ${call.id}`);
    const target = call.askingRunId ?? child.id;
    const talk = call.talkable;
    return html`<div
      class="row is-linked tone-${look.tone}"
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
      ${content}
      ${waIcon(talk ? 'comment' : 'chevron-right', {
        className: 'row-open',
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
