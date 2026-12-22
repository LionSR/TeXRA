/**
 * An interactive view a model wrote into its answer, drawn where its fence
 * stands. The code runs in the view's own sandbox (`viewRealm.ts`), which
 * hands back a tree of controls; this element draws that tree with the kit's
 * controls and sends each change back. A view that fails shows why, with its
 * code.
 */

// Third-party imports
import '@awesome.me/webawesome/dist/components/option/option.js';
import '@awesome.me/webawesome/dist/components/radio/radio.js';
import '@awesome.me/webawesome/dist/components/select/select.js';
import WaRadioGroup from '@awesome.me/webawesome/dist/components/radio-group/radio-group.js';
import WaSwitch from '@awesome.me/webawesome/dist/components/switch/switch.js';
import { Result } from 'effect';
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
import { live } from 'lit/directives/live.js';
import { unsafeHTML } from 'lit/directives/unsafe-html.js';

// Local imports
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { TexraElement } from '@ui/litBase';
import { renderMarkdownHtml } from '@ui/progress/formatters/markdownRenderer';
import { katexStyleSheet } from '@ui/progress/styles/logStyles';
import { markdownStyles } from '@ui/styles/markdownStyles';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { readSelectValue } from '@ui/wa/selectTemplates';
import type { ViewNode } from './viewNode';
import { openViewRealm, type Rendering, type ViewRealm } from './viewRealm';
import './ViewPlot';

/** Up to this many options are all shown; more go in a menu. */
const MAX_VISIBLE_OPTIONS = 4;

@customElement('live-view')
export class LiveView extends TexraElement {
  static override styles = [
    TexraElement.styles,
    katexStyleSheet,
    markdownStyles,
    css`
      :host {
        display: block;
        margin: var(--wa-space-s) 0;
        padding: var(--wa-space-s) var(--wa-space-m);
        border: var(--border-thin) solid var(--color-border);
        border-radius: var(--panel-radius);
      }

      .column {
        display: flex;
        flex-direction: column;
        gap: var(--wa-space-s);
      }

      .row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--wa-space-s) var(--wa-space-l);
      }

      .row > * {
        flex: 1 1 14em;
        min-width: 0;
      }

      .row > :is(.markdown-content, wa-button, .choice) {
        flex: 0 1 auto;
      }

      .control {
        display: flex;
        align-items: center;
        gap: var(--wa-space-s);
        font-size: var(--font-size);
      }

      .markdown-content > p {
        margin: 0;
      }

      input[type='range'] {
        flex: 1 1 8em;
        min-width: 0;
        max-width: 24em;
        accent-color: var(--wa-color-brand-fill-loud);
      }

      output {
        min-width: 4ch;
        font-variant-numeric: tabular-nums;
      }

      .failure {
        color: var(--color-error);
      }
    `,
  ];

  /** The view's code, as its fence holds it. */
  @property() source = '';

  @state() private shown?: Rendering;
  private realm?: ViewRealm;

  override connectedCallback(): void {
    super.connectedCallback();
    void this.open();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.realm?.dispose();
    this.realm = undefined;
  }

  private async open(): Promise<void> {
    try {
      const realm = await openViewRealm(this.source);
      if (!this.isConnected || this.realm !== undefined) {
        realm.dispose();
        return;
      }
      this.realm = realm;
      this.shown = realm.start();
    } catch (error) {
      this.shown = Result.fail(toErrorMessage(error));
    }
  }

  private send(handler: number | undefined, value: unknown): void {
    if (handler === undefined || this.realm === undefined) return;
    this.shown = this.realm.dispatch(handler, value);
  }

  override render(): TemplateResult | typeof nothing {
    if (this.shown === undefined) return nothing;
    return Result.match(this.shown, {
      onSuccess: (nodes) =>
        html`<div class="column">${this.renderNodes(nodes)}</div>`,
      onFailure: (message) =>
        html`<div class="failure">This view could not be shown. ${message}</div>
          <div class="markdown-content">
            <pre><code>${this.source}</code></pre>
          </div>`,
    });
  }

  private readonly renderNodes = (
    nodes: readonly ViewNode[],
  ): TemplateResult[] => nodes.map((node) => this.renderNode(node));

  private renderNode(node: ViewNode): TemplateResult {
    if (typeof node === 'string') return this.renderText(node);
    switch (node.tag) {
      case 'Column':
        return html`<div class="column">
          ${this.renderNodes(node.children)}
        </div>`;
      case 'Row':
        return html`<div class="row">${this.renderNodes(node.children)}</div>`;
      case 'Markdown':
        return this.renderText(node.text);
      case 'PlotArea':
        return html`<view-plot .plot=${node}></view-plot>`;
      case 'Button':
        return renderLabeledActionButton({
          kind: 'secondary',
          text: node.children.join(''),
          onClick: () => this.send(node.onClick, null),
        });
      case 'Switch':
        // prettier-ignore
        return html`<wa-switch .checked=${live(node.checked)} @change=${(event: Event) => {
          if (event.currentTarget instanceof WaSwitch)
            this.send(node.onChange, event.currentTarget.checked);
        }}>${this.renderLabel(node.label)}</wa-switch>`;
      case 'Slider':
        return html`<label class="control">
          ${this.renderLabel(node.label)}
          <input
            type="range"
            min=${node.min}
            max=${node.max}
            step=${node.step ?? 'any'}
            .value=${live(String(node.value))}
            @input=${(event: Event) => {
              if (event.currentTarget instanceof HTMLInputElement)
                this.send(node.onChange, event.currentTarget.valueAsNumber);
            }}
          />
          <output>${Number(node.value.toPrecision(4))}</output>
        </label>`;
      case 'Select':
        return this.renderSelect(node);
    }
  }

  private renderSelect(
    node: Extract<ViewNode, { readonly tag: 'Select' }>,
  ): TemplateResult {
    const choice =
      node.options.length <= MAX_VISIBLE_OPTIONS
        ? html`<wa-radio-group
            class="settings-choice"
            label=${node.label ?? 'Choice'}
            orientation="horizontal"
            .value=${live(node.value)}
            @change=${(event: Event) => {
              if (event.currentTarget instanceof WaRadioGroup)
                this.send(node.onChange, event.currentTarget.value);
            }}
            >${node.options.map(
              (option) =>
                html`<wa-radio appearance="button" value=${option}
                  >${option}</wa-radio
                >`,
            )}</wa-radio-group
          >`
        : html`<wa-select
            aria-label=${node.label ?? 'Choice'}
            .value=${live(node.value)}
            @change=${(event: Event) =>
              this.send(node.onChange, readSelectValue(event))}
            >${node.options.map(
              (option) =>
                html`<wa-option value=${option}>${option}</wa-option>`,
            )}</wa-select
          >`;
    return html`<div class="control choice">
      ${this.renderLabel(node.label)}${choice}
    </div>`;
  }

  /** Text is Markdown with math, through the renderer the answer uses, which
   *  escapes any markup in it. */
  private renderText(text: string): TemplateResult {
    return html`<div class="markdown-content">
      ${unsafeHTML(renderMarkdownHtml(text))}
    </div>`;
  }

  private renderLabel(label: string | undefined) {
    return label === undefined
      ? nothing
      : html`<span class="markdown-content"
          >${unsafeHTML(renderMarkdownHtml(label))}</span
        >`;
  }
}
