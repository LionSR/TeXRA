// Third-party imports
import { Number as Num } from 'effect';
import { LitElement, css, html, unsafeCSS, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { createRef, ref } from 'lit/directives/ref.js';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

import { onWaColorSchemeChange } from '@ui/wa/waColorScheme';
import { resolveXtermTheme, xtermStyles } from '@ui/wa/xtermTheme';

const MIN_SCROLLBACK = 4_000;

/** Maximum visible rows before terminal scrolls internally. */
const MAX_VISIBLE_ROWS = 20;

/**
 * Events that signal the ancestor `<wa-details>` disclosure revealed this
 * terminal, so it should refit to its now-visible container. `wa-show` fires
 * synchronously when the disclosure starts opening (immediate-open case) and
 * `wa-after-show` once its reveal animation finishes (accurate final layout
 * for the fit-addon column/row calculation).
 */
const TERMINAL_REFIT_EVENTS = ['wa-show', 'wa-after-show'] as const;

/** Ancestor selector for the `<wa-details>` disclosure container. */
const DETAILS_ANCESTOR_SELECTOR = 'wa-details';

/**
 * Read-only terminal renderer for shell output.
 * Uses xterm.js for ANSI colors/formatting without interactive input.
 */
@customElement('terminal-output')
class TerminalOutput extends LitElement {
  static override styles = [
    css`
      ${unsafeCSS(xtermStyles)}

      :host {
        display: block;
      }

      .terminal-container {
        overflow: hidden;
      }

      /* xterm removes its own outline. Restore the shared focus treatment on
         the visible terminal surface when its hidden textarea receives
         keyboard focus. Keep it inset so the container does not clip it. */
      .xterm:has(.xterm-helper-textarea:focus-visible) {
        outline: var(--focus-ring-width) solid var(--wa-color-focus);
        outline-offset: calc(-1 * var(--focus-ring-offset));
      }

      :host([fill]),
      :host([fill]) .terminal-container {
        height: 100%;
      }
    `,
  ];

  @property({ type: String }) text = '';

  /**
   * Fill the host box instead of sizing rows to the content.
   *
   * Tool cards embed a terminal inside a growing disclosure, so there the row
   * count follows the content up to {@link MAX_VISIBLE_ROWS}. A stream pane
   * gives the terminal a fixed-height box and expects it to fill it and scroll
   * internally, which is what this selects.
   */
  @property({ type: Boolean, reflect: true }) fill = false;

  private readonly terminalContainer = createRef<HTMLDivElement>();

  private terminal: Terminal | null = null;
  /** Theme tokens this terminal already reported missing. */
  private readonly reportedTokens = new Set<string>();
  private fitAddon: FitAddon | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private unsubscribeTheme: (() => void) | null = null;
  private detailsElement: Element | null = null;
  private isFlushingText = false;
  private renderedText = '';
  private renderedRowCount = 1;

  override connectedCallback(): void {
    super.connectedCallback();
    this.detailsElement = this.closest(DETAILS_ANCESTOR_SELECTOR);
    for (const eventName of TERMINAL_REFIT_EVENTS) {
      this.detailsElement?.addEventListener(eventName, this.refitIfVisible);
    }

    this.resizeObserver = new ResizeObserver(this.refitIfVisible);
    this.resizeObserver.observe(this);
  }

  private refreshTheme(): void {
    const container = this.terminalContainer.value;
    if (!this.terminal || !container) return;
    const { theme } = resolveXtermTheme(container, this.reportedTokens);
    this.terminal.options.theme = theme;
  }

  override updated(changedProperties: Map<string, unknown>): void {
    if (this.terminal && changedProperties.has('text'))
      this.renderTerminalText();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();

    for (const eventName of TERMINAL_REFIT_EVENTS) {
      this.detailsElement?.removeEventListener(eventName, this.refitIfVisible);
    }
    this.detailsElement = null;

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.unsubscribeTheme?.();
    this.unsubscribeTheme = null;

    this.terminal?.dispose();
    this.terminal = null;
    this.fitAddon = null;
    this.isFlushingText = false;
    this.renderedText = '';
    this.renderedRowCount = 1;
  }

  // A closed disclosure can have a width even though its content is
  // skipped. Let the first visible layout create xterm and read the
  // latest text, including any output produced while the card was closed.
  private readonly refitIfVisible = (): void => {
    const container = this.terminalContainer.value;
    if (!container || !this.checkVisibility() || this.clientWidth === 0) return;

    if (!this.terminal) {
      // The container, not the host: this element's shadow root has no slot,
      // so a colour probe appended to the host itself is never rendered.
      const { theme, fontFamily } = resolveXtermTheme(
        container,
        this.reportedTokens,
      );
      const editorFontSize = Number.parseFloat(
        getComputedStyle(this).getPropertyValue('--wa-editor-font-size'),
      );
      this.terminal = new Terminal({
        disableStdin: true,
        convertEol: true,
        scrollback: MIN_SCROLLBACK,
        fontFamily,
        fontSize: Number.isFinite(editorFontSize) ? editorFontSize : 12,
        // Without this, xterm paints the buffer only to a canvas. Its supported
        // accessibility tree exposes the read-only output as text instead.
        screenReaderMode: true,
        theme,
      });

      this.fitAddon = new FitAddon();
      this.terminal.loadAddon(this.fitAddon);
      this.terminal.open(container);
      this.terminal.textarea?.setAttribute('aria-label', 'Terminal output');
      this.terminal.element
        ?.querySelector<HTMLElement>('.live-region')
        ?.setAttribute('aria-live', 'off');
      this.unsubscribeTheme = onWaColorSchemeChange(() => this.refreshTheme());
    }
    this.renderTerminalText();

    // Get optimal column and row count from FitAddon (based on container box)
    const dims = this.fitAddon?.proposeDimensions();
    const cols = dims?.cols ?? this.terminal.cols;

    // Size rows to content instead of filling the container, unless the host
    // asked for a fill.
    const buffer = this.terminal.buffer.active;
    const contentRows = buffer.baseY + buffer.cursorY + 1;
    const rows = this.fill
      ? (dims?.rows ?? this.terminal.rows)
      : Num.clamp(contentRows, { minimum: 1, maximum: MAX_VISIBLE_ROWS });

    if (cols !== this.terminal.cols || rows !== this.terminal.rows) {
      this.terminal.resize(cols, rows);
    }
  };

  private renderTerminalText(): void {
    const { terminal, text } = this;
    if (
      !terminal ||
      this.isFlushingText ||
      this.renderedText === text ||
      !this.checkVisibility()
    )
      return;

    const buffer = terminal.buffer.active;
    const distanceFromBottom = buffer.baseY - buffer.viewportY;
    const append = text.startsWith(this.renderedText);
    const chunk = append ? text.slice(this.renderedText.length) : text;
    let rows = append ? this.renderedRowCount : 1;
    for (let i = chunk.indexOf('\n'); i >= 0; i = chunk.indexOf('\n', i + 1))
      rows += 1;
    const scrollback = Math.max(MIN_SCROLLBACK, rows);
    if (terminal.options.scrollback !== scrollback)
      terminal.options.scrollback = scrollback;
    if (!append) terminal.reset();

    // xterm tells us when the buffer reflects the write. A slower parser
    // can skip intermediate snapshots and continue from the latest text.
    this.isFlushingText = true;
    terminal.write(chunk, () => {
      if (this.terminal !== terminal) return;
      this.isFlushingText = false;
      this.renderedText = text;
      this.renderedRowCount = rows;
      if (distanceFromBottom > 1)
        terminal.scrollToLine(
          Math.max(0, terminal.buffer.active.baseY - distanceFromBottom),
        );
      this.refitIfVisible();
    });
  }

  override render(): TemplateResult {
    return html`<div
      class="terminal-container"
      ${ref(this.terminalContainer)}
    ></div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'terminal-output': TerminalOutput;
  }
}
