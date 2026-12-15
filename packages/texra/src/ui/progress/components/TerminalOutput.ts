// Third-party imports
import { Number as Num } from 'effect';
import { LitElement, css, html, unsafeCSS, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { createRef, ref } from 'lit/directives/ref.js';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';

// Local imports - transcript and theme
import type { TranscriptRow } from '@texra-ai/worldline/transcript';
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

type TerminalText = string | readonly TranscriptRow[];

function terminalText(source: TerminalText): string {
  if (typeof source === 'string') return source;
  let text = '';
  for (const row of source) {
    if (row.kind === 'log') text += row.text.full;
  }
  return text;
}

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

  @property({ attribute: false }) text: TerminalText = '';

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

  /** The xterm this element opened at its first visible layout, with what
   *  lives exactly as long as it does; null until then and once detached. */
  private xterm: {
    readonly terminal: Terminal;
    readonly fit: FitAddon;
    readonly stopTheme: () => void;
    /** A write xterm has not yet reported done. */
    flushing: boolean;
    /** The text the buffer shows, and the rows it takes. */
    renderedText: TerminalText;
    renderedRows: number;
  } | null = null;
  /** Theme tokens this terminal already reported missing. */
  private readonly reportedTokens = new Set<string>();
  private resizeObserver: ResizeObserver | null = null;
  private detailsElement: Element | null = null;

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
    if (!this.xterm || !container) return;
    const { theme } = resolveXtermTheme(container, this.reportedTokens);
    this.xterm.terminal.options.theme = theme;
  }

  override updated(changedProperties: Map<string, unknown>): void {
    if (this.xterm && changedProperties.has('text')) this.renderTerminalText();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();

    for (const eventName of TERMINAL_REFIT_EVENTS) {
      this.detailsElement?.removeEventListener(eventName, this.refitIfVisible);
    }
    this.detailsElement = null;

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.xterm?.stopTheme();
    this.xterm?.terminal.dispose();
    this.xterm = null;
  }

  // A closed disclosure can have a width even though its content is
  // skipped. Let the first visible layout create xterm and read the
  // latest text, including any output produced while the card was closed.
  private readonly refitIfVisible = (): void => {
    const container = this.terminalContainer.value;
    if (!container || !this.checkVisibility() || this.clientWidth === 0) return;

    if (!this.xterm) {
      // The container, not the host: this element's shadow root has no slot,
      // so a colour probe appended to the host itself is never rendered.
      const { theme, fontFamily } = resolveXtermTheme(
        container,
        this.reportedTokens,
      );
      const editorFontSize = Number.parseFloat(
        getComputedStyle(this).getPropertyValue('--wa-editor-font-size'),
      );
      const terminal = new Terminal({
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

      const fit = new FitAddon();
      terminal.loadAddon(fit);
      terminal.open(container);
      terminal.textarea?.setAttribute('aria-label', 'Terminal output');
      terminal.element
        ?.querySelector<HTMLElement>('.live-region')
        ?.setAttribute('aria-live', 'off');
      this.xterm = {
        terminal,
        fit,
        stopTheme: onWaColorSchemeChange(() => this.refreshTheme()),
        flushing: false,
        renderedText: '',
        renderedRows: 1,
      };
    }
    const { terminal, fit } = this.xterm;
    this.renderTerminalText();

    // Get optimal column and row count from FitAddon (based on container box)
    const dims = fit.proposeDimensions();
    const cols = dims?.cols ?? terminal.cols;

    // Size rows to content instead of filling the container, unless the host
    // asked for a fill.
    const buffer = terminal.buffer.active;
    const contentRows = buffer.baseY + buffer.cursorY + 1;
    const rows = this.fill
      ? (dims?.rows ?? terminal.rows)
      : Num.clamp(contentRows, { minimum: 1, maximum: MAX_VISIBLE_ROWS });

    if (cols !== terminal.cols || rows !== terminal.rows) {
      terminal.resize(cols, rows);
    }
  };

  private renderTerminalText(): void {
    const { xterm, text } = this;
    if (
      !xterm ||
      xterm.flushing ||
      xterm.renderedText === text ||
      !this.checkVisibility()
    )
      return;
    const { terminal } = xterm;

    const buffer = terminal.buffer.active;
    const distanceFromBottom = buffer.baseY - buffer.viewportY;
    // A process appends immutable log rows. The last row we wrote marks
    // where to continue, even across hidden or skipped updates. On replay
    // compare the text, as for a tool card, to avoid repeating escapes.
    const previous = xterm.renderedText;
    const continued =
      typeof text !== 'string' &&
      typeof previous !== 'string' &&
      previous.at(-1) === text[previous.length - 1];
    const before = continued ? '' : terminalText(previous);
    const after = terminalText(continued ? text.slice(previous.length) : text);
    if (before === after) {
      xterm.renderedText = text;
      return;
    }
    const append = after.startsWith(before);
    const chunk = append ? after.slice(before.length) : after;
    let rows = append ? xterm.renderedRows : 1;
    for (let i = chunk.indexOf('\n'); i >= 0; i = chunk.indexOf('\n', i + 1))
      rows += 1;
    const scrollback = Math.max(MIN_SCROLLBACK, rows);
    if (terminal.options.scrollback !== scrollback)
      terminal.options.scrollback = scrollback;
    if (!append) terminal.reset();

    // xterm tells us when the buffer reflects the write. A slower parser
    // can skip intermediate snapshots and continue from the latest text.
    xterm.flushing = true;
    terminal.write(chunk, () => {
      if (this.xterm !== xterm) return;
      xterm.flushing = false;
      xterm.renderedText = text;
      xterm.renderedRows = rows;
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
