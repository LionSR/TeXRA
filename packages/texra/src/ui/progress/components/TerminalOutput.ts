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

interface TerminalTextUpdatePlan {
  reset: boolean;
  textToWrite: string;
}

function planTerminalTextUpdate(
  renderedText: string,
  nextText: string,
): TerminalTextUpdatePlan {
  if (nextText.startsWith(renderedText)) {
    return {
      reset: false,
      textToWrite: nextText.slice(renderedText.length),
    };
  }

  return {
    reset: true,
    textToWrite: nextText,
  };
}

function countTerminalRows(text: string): number {
  let rows = 1;
  for (const char of text) {
    if (char === '\n') rows += 1;
  }
  return rows;
}

function nextTerminalRowCount(
  previousRowCount: number,
  updatePlan: TerminalTextUpdatePlan,
): number {
  return updatePlan.reset
    ? countTerminalRows(updatePlan.textToWrite)
    : previousRowCount + countTerminalRows(updatePlan.textToWrite) - 1;
}

/**
 * Read-only terminal renderer for shell output.
 * Uses xterm.js for ANSI colors/formatting without interactive input.
 */
@customElement('terminal-output')
export class TerminalOutput extends LitElement {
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
  private needsFlush = false;
  private pendingText = '';
  private renderedText = '';
  private renderedRowCount = countTerminalRows('');

  private readonly handleDetailsToggle = (): void => {
    this.refitIfVisible();
  };

  private readonly handleWindowResize = (): void => {
    this.refitIfVisible();
  };

  override firstUpdated(): void {
    const container = this.terminalContainer.value;
    if (!container) throw new Error('TerminalOutput rendered no container');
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

    this.attachResizeHooks();
    this.unsubscribeTheme = onWaColorSchemeChange(() => this.refreshTheme());
    this.refitIfVisible();
  }

  private refreshTheme(): void {
    const container = this.terminalContainer.value;
    if (!this.terminal || !container) return;
    const { theme } = resolveXtermTheme(container, this.reportedTokens);
    this.terminal.options.theme = theme;
  }

  override updated(changedProperties: Map<string, unknown>): void {
    if (!changedProperties.has('text')) return;
    this.pendingText = this.text;
    this.needsFlush = true;
    this.renderTerminalText();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();

    for (const eventName of TERMINAL_REFIT_EVENTS) {
      this.detailsElement?.removeEventListener(
        eventName,
        this.handleDetailsToggle,
      );
    }
    this.detailsElement = null;
    window.removeEventListener('resize', this.handleWindowResize);

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.unsubscribeTheme?.();
    this.unsubscribeTheme = null;

    this.terminal?.dispose();
    this.terminal = null;
    this.fitAddon = null;
  }

  private attachResizeHooks(): void {
    this.detailsElement = this.closest(DETAILS_ANCESTOR_SELECTOR);
    for (const eventName of TERMINAL_REFIT_EVENTS) {
      this.detailsElement?.addEventListener(
        eventName,
        this.handleDetailsToggle,
      );
    }
    window.addEventListener('resize', this.handleWindowResize);

    this.resizeObserver = new ResizeObserver(() => {
      this.refitIfVisible();
    });
    this.resizeObserver.observe(this);
  }

  /**
   * Re-measure against the current container box. Public because a host that
   * keeps this element in the DOM while hidden (the stream-pane cache) has to
   * say when it became visible — `offsetParent` is null until then, so every
   * fit attempted while hidden is skipped.
   */
  refitIfVisible(): void {
    if (!this.terminal || !this.fitAddon) return;
    if (this.offsetParent === null) return;

    const { width } = this.getBoundingClientRect();
    if (width === 0) return;

    // Get optimal column and row count from FitAddon (based on container box)
    const dims = this.fitAddon.proposeDimensions();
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
  }

  /** Pin the viewport to the newest output. */
  scrollToBottom(): void {
    this.terminal?.scrollToBottom();
  }

  private renderTerminalText(): void {
    if (this.isFlushingText) return;

    this.isFlushingText = true;
    void this.flushTerminalText();
  }

  private async flushTerminalText(): Promise<void> {
    try {
      while (this.needsFlush) {
        this.needsFlush = false;
        if (!this.terminal) continue;
        const terminal = this.terminal;

        const text = this.pendingText;
        const activeBuffer = terminal.buffer.active;
        const previousBaseY = activeBuffer.baseY;
        const previousViewportY = activeBuffer.viewportY;
        const distanceFromBottom = previousBaseY - previousViewportY;
        const wasPinnedToBottom = distanceFromBottom <= 1;

        const updatePlan = planTerminalTextUpdate(this.renderedText, text);
        const rowCount = nextTerminalRowCount(
          this.renderedRowCount,
          updatePlan,
        );
        const scrollback = Math.max(MIN_SCROLLBACK, rowCount);
        if (terminal.options.scrollback !== scrollback) {
          // xterm rejects whole-object options assignment ('cols'/'rows' are
          // constructor-only); set the single option instead.
          terminal.options.scrollback = scrollback;
        }

        if (updatePlan.reset) {
          terminal.reset();
        }
        await this.writeTerminalText(terminal, updatePlan.textToWrite);

        if (!this.terminal || this.terminal !== terminal) continue;

        this.renderedText = text;
        this.renderedRowCount = rowCount;
        if (!wasPinnedToBottom) {
          const nextBaseY = terminal.buffer.active.baseY;
          const targetViewportY = Math.max(0, nextBaseY - distanceFromBottom);
          terminal.scrollToLine(targetViewportY);
        }

        this.refitIfVisible();
      }
    } finally {
      this.isFlushingText = false;
      if (this.needsFlush) {
        this.renderTerminalText();
      }
    }
  }

  private async writeTerminalText(
    terminal: Terminal,
    text: string,
  ): Promise<void> {
    if (!text) return;

    // Whichever lands first wins; a promise ignores every later resolve.
    await new Promise<void>((resolve) => {
      terminal.write(text, resolve);
      setTimeout(() => resolve(), 100);
    });
  }

  override render(): TemplateResult {
    return html`<div
      class="terminal-container"
      ${ref(this.terminalContainer)}
    ></div>`;
  }
}
