/**
 * `<run-conversation>`: the body of the selected run. A switch on the
 * run's `program` and `identity.kind` over plain properties; the three
 * bodies take the same four records and nothing is provided by context.
 */
import { LitElement, css, html, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';

import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import type { Surface } from '@texra/shared/session/surface';
import type { SessionView, RunView } from '@texra-ai/worldline/schemas';

import './ToolUseRunContent';
import './ProgramRunContent';
import './ProcessRunContent';

@customElement('run-conversation')
export class RunConversation extends LitElement {
  static override styles = css`
    :host {
      /* One reading measure across the request dock, transcript and footer.
         The log scroller stays full-width; its contents use the same gutter. */
      --conversation-width: 760px;
      --conversation-gutter: var(--wa-space-m);
      container-type: inline-size;
      display: flex;
      flex-direction: column;
      flex: 1;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
      background: var(--wa-color-surface-default);
      color: var(--wa-color-text-normal);
    }

    @container (max-width: 520px) {
      :host {
        --conversation-gutter: var(--wa-space-s);
      }
    }

    tool-use-run-content,
    program-run-content,
    process-run-content {
      display: flex;
      flex: 1 1 auto;
      flex-direction: column;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
    }
  `;

  /** The app mounts a conversation only for a selected run, once the
   *  first snapshot is in (`ProgressApp.render`). */
  @property({ attribute: false }) run!: RunView;
  @property({ attribute: false }) view!: SessionView;
  @property({ attribute: false }) surface!: Surface;
  @property({ attribute: false }) host!: HostSnapshot;

  override render(): TemplateResult {
    const { run, view, surface } = this;

    if (run.identity.kind === 'process') {
      return html`<process-run-content
        .run=${run}
        .view=${view}
        .surface=${surface}
        .host=${this.host}
      ></process-run-content>`;
    }

    return run.program
      ? html`<program-run-content
          .run=${run}
          .view=${view}
          .surface=${surface}
          .host=${this.host}
        ></program-run-content>`
      : html`<tool-use-run-content
          .run=${run}
          .view=${view}
          .surface=${surface}
          .host=${this.host}
        ></tool-use-run-content>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'run-conversation': RunConversation;
  }
}
