// Third-party imports
import { LitElement, css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, state } from 'lit/decorators.js';
// Local imports - shared modules
import { extractErrorMessage } from '@texra-ai/worldline/schemas';
import { DESKTOP_THEME_KIND, type Theme } from '@texra/shared/ipc';
import { loadMonaco, type MonacoModule } from '@ui/monaco/monacoLoader';
import { commonViewStyles, designTokens } from '@ui/styles';

// Local imports - shared Web Awesome helpers
import { statusGlyph } from '@ui/copy/runStatus';
import { renderEmptyState } from '@ui/wa/emptyState';
import { renderLoadingState } from '@ui/wa/loadingState';
import { applyMonacoTheme } from './monacoTheme';
import { monacoPresentationOptions } from './monacoOptions';
import { installMonacoCommandDescriptions } from './monacoCommandDescriptions';

type DiffEditor = ReturnType<MonacoModule['editor']['createDiffEditor']>;

@customElement('texra-diff-view')
class TexraDiffView extends LitElement {
  static override styles = [
    designTokens,
    commonViewStyles,
    css`
      :host {
        display: block;
        --diff-min-height: 240px;
        height: 100%;
        min-height: 0;
      }

      .diff-view {
        display: flex;
        height: 100%;
        min-height: 0;
        background: var(--wa-color-surface-default);
      }

      ::slotted(.desktop-diff-editor) {
        flex: 1;
        width: 100%;
        height: 100%;
        min-width: 0;
        min-height: 0;
      }

      :is(.loading-state, .empty-state) {
        min-height: var(--diff-min-height);
        border: var(--border-thin) solid var(--color-border);
        background: var(--color-bg-secondary);
      }
    `,
  ];

  @property({ attribute: false }) originalText = '';
  @property({ attribute: false }) proposedText = '';
  @property() language = 'plaintext';

  @property({ attribute: false })
  hostTheme: Theme = DESKTOP_THEME_KIND.DARK;
  /** The Monaco load in flight, when one is: the one fact "loading" and
   *  "which load is current" both read, so neither can outlive the other. */
  @state() private editorLoad: Promise<void> | undefined;
  @state() private errorMessage = '';

  private editor?: DiffEditor;
  private monaco?: MonacoModule;
  private resizeObserver?: ResizeObserver;
  private readonly editorContainer = document.createElement('div');
  private disposeCommandTooltips: (() => void) | undefined;

  override connectedCallback(): void {
    super.connectedCallback();
    // Monaco and its popups share the document stylesheet with the source
    // editor. The component's slot retains the diff frame and sizing.
    this.editorContainer.className = 'desktop-diff-editor';
    this.append(this.editorContainer);
    this.ensureEditor();
  }

  override disconnectedCallback(): void {
    // Disconnecting abandons the load in flight: no longer current, its
    // completion changes nothing.
    this.editorLoad = undefined;
    this.resizeObserver?.disconnect();
    this.disposeMonacoObjects();
    super.disconnectedCallback();
  }

  protected override willUpdate(changed: Map<string, unknown>): void {
    const models = this.editor?.getModel();
    if (models && this.monaco) {
      if (changed.has('language')) {
        this.monaco.editor.setModelLanguage(models.original, this.language);
        this.monaco.editor.setModelLanguage(models.modified, this.language);
      }
      if (changed.has('originalText'))
        models.original.setValue(this.originalText);
      if (changed.has('proposedText'))
        models.modified.setValue(this.proposedText);
      if (changed.has('hostTheme')) this.applyTheme();
    } else if (
      this.errorMessage &&
      this.isConnected &&
      (changed.has('originalText') ||
        changed.has('proposedText') ||
        changed.has('language'))
    ) {
      this.ensureEditor();
    }
  }

  override render(): TemplateResult {
    if (this.errorMessage) {
      return renderEmptyState({
        icon: statusGlyph({ tone: 'danger' }),
        title: 'Failed to load diff editor',
        body: this.errorMessage,
        headingTag: 'h3',
      });
    }
    const loading = this.editorLoad !== undefined;
    return html`
      ${loading ? renderLoadingState('Loading diff…') : nothing}
      <div class="diff-view" ?hidden=${loading}>
        <slot></slot>
      </div>
    `;
  }

  /** Start the editor's load unless one is in flight or it is built. */
  private ensureEditor(): void {
    if (this.editor || this.editorLoad) return;
    const load = this.loadEditor(() => this.editorLoad === load);
    this.editorLoad = load;
  }

  /** `current`: whether this load is still the element's; a disconnect in
   *  the meantime abandoned it, and a reconnect may have started another. */
  private async loadEditor(current: () => boolean): Promise<void> {
    this.errorMessage = '';
    try {
      const monaco = await loadMonaco();
      if (!current() || !this.isConnected) return;
      const container = this.editorContainer;
      this.disposeCommandTooltips = installMonacoCommandDescriptions(container);

      this.monaco = monaco;
      this.applyTheme();
      this.editor = monaco.editor.createDiffEditor(container, {
        ...monacoPresentationOptions(this),
        automaticLayout: false,
        enableSplitViewResizing: true,
        originalEditable: false,
        readOnly: true,
        renderOverviewRuler: true,
        renderSideBySide: true,
      });
      // The editor owns this pair until it disconnects. Switching previews
      // updates the text in place, keeping both models attached.
      this.editor.setModel({
        original: monaco.editor.createModel(this.originalText, this.language),
        modified: monaco.editor.createModel(this.proposedText, this.language),
      });
      this.observeResize(container);
    } catch (error) {
      if (current())
        this.errorMessage = extractErrorMessage(error) ?? 'Unknown error.';
    } finally {
      if (current()) this.editorLoad = undefined;
    }
  }

  private observeResize(container: HTMLElement): void {
    const layout = () => {
      const { clientWidth: width, clientHeight: height } = container;
      if (width > 0 && height > 0) this.editor?.layout({ width, height });
    };
    this.resizeObserver?.disconnect();
    this.resizeObserver = new ResizeObserver(layout);
    this.resizeObserver.observe(container);
    layout();
  }

  private applyTheme(): void {
    if (this.monaco)
      applyMonacoTheme(this.monaco, this.hostTheme, document.body);
  }

  private disposeMonacoObjects(): void {
    this.disposeCommandTooltips?.();
    this.disposeCommandTooltips = undefined;
    const models = this.editor?.getModel();
    this.editor?.dispose();
    this.editor = undefined;
    models?.original.dispose();
    models?.modified.dispose();
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'texra-diff-view': TexraDiffView;
  }
}
