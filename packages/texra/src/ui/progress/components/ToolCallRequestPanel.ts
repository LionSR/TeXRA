/** Tool call request card: "Use the tool `deploy`" and the call's input. */

// Third-party imports
import { html, type TemplateResult } from 'lit';
import { customElement } from 'lit/decorators.js';

// Local imports - progress view styles
import { REQUEST_ASK, toolCallFacts } from '@ui/copy/requestCards';
import { codeBlockStyles } from '../styles/codeBlockStyles';

// Local imports - progress view formatters
import { buildCodeBlock } from '../formatters/htmlBuilders';

// Local imports - base class
import { BaseRequestPanel } from './BaseRequestPanel';

@customElement('tool-call-request-panel')
export class ToolCallRequestPanel extends BaseRequestPanel<'toolCall'> {
  static override styles = [BaseRequestPanel.styles, codeBlockStyles];

  protected override renderAsk(): TemplateResult {
    return html`${REQUEST_ASK.toolCall}
      <code
        ><bdi dir="ltr">${toolCallFacts(this.permission.data).name}</bdi></code
      >`;
  }

  override render(): TemplateResult {
    const { input } = toolCallFacts(this.permission.data);
    return this.renderCard(buildCodeBlock(input, 'yaml', 'tool-command-input'));
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'tool-call-request-panel': ToolCallRequestPanel;
  }
}
