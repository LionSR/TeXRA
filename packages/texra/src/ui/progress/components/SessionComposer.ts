/**
 * The composer, one component in two states. Expanded, it is the
 * new-task launcher: the instruction, a chip for the model (and the
 * working directory, only with two or more roots), and the polish,
 * dictation, attach, and send controls. Open on an agent's proposal (a
 * proposal card's Edit), its send
 * approves that proposal with the form's changes. The follow-up keeps a two-line writing area and a separate action
 * row, under a line that offers the parent instead when there is one.
 *
 * It reads `Surface` (the draft or the launch selections) and the `host`
 * snapshot (the catalogs) and dispatches the action for every change: a
 * `SurfaceAction` for text and selections, a `HostCommand` for launch,
 * polish, dictation, pickers, and pasted images, a `RuntimeCommand` for a
 * follow-up. It holds no draft of its own.
 */
import type { Signal } from '@lit-labs/signals';
import { css, html, nothing, type TemplateResult } from 'lit';
import { customElement, property, query, state } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { guard } from 'lit/directives/guard.js';
import { live } from 'lit/directives/live.js';

import '@awesome.me/webawesome/dist/components/button/button.js';
import '@awesome.me/webawesome/dist/components/lightbox/lightbox.js';
import '@awesome.me/webawesome/dist/components/lightbox-item/lightbox-item.js';
import '@awesome.me/webawesome/dist/components/dropdown/dropdown.js';
import '@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js';
import '@awesome.me/webawesome/dist/components/icon/icon.js';
import '@awesome.me/webawesome/dist/components/tooltip/tooltip.js';

import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import {
  canSendFollowUp,
  EMPTY_DRAFT,
  runDraft,
  type FollowUpDraft,
  type Surface,
} from '@texra/shared/session/surface';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import {
  clipboardImageFiles,
  getExtensionFromMimeType,
  readFileAsBase64,
} from '@ui/progress/clipboardImages';
import {
  deleteImageChip,
  generatePastedImageName,
  imageChip,
  imageChips,
  nextImageNumber,
  renumberImageChips,
} from '@texra/shared/utils/pastedImageName';
import { TexraElement } from '@ui/litBase';
import { captionDeclarations } from '@ui/styles/commonViewStyles';
import {
  growingTextareaDeclarations,
  truncateDeclarations,
} from '@ui/styles/controlStyles';
import { fieldFocusDeclarations } from '@ui/styles/selectStyles';
import {
  renderChipTrigger,
  renderIconActionButton,
  renderLabeledActionButton,
} from '@ui/wa/actionButtons';
import { isCommitEnter } from '@ui/wa/keyActivation';
import { factDot } from '@ui/wa/factDot';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import './ModelPicker';
import './QueuedFollowUps';
import { launcherChipMenus, type ChipMenu } from './composerChipMenus';
import {
  acceptsFollowUp,
  externalAgentOf,
  formatResultCount,
  type RunView,
  type RunId,
  type SessionView,
} from '@texra-ai/worldline/schemas';

/** A paste the field cannot show without scrolling: longer than its
 *  tallest size holds, or a wall of text on few lines. */
const LONG_PASTE = { lines: 10, characters: 1000 } as const;

/** The chip a long paste stands behind in the field, numbered so that two
 *  pastes of the same length differ. */
const pastedTextChip = (count: number, size: string): string =>
  `[Paste ${count} · ${size}]`;

@customElement('session-composer')
export class SessionComposer extends TexraElement {
  static override styles = [
    TexraElement.styles,
    css`
      :host {
        display: block;
        min-width: 0;
        container-type: inline-size;
      }

      .routing {
        display: flex;
        align-items: center;
        gap: var(--wa-space-2xs);
        padding: var(--wa-space-3xs) var(--wa-space-2xs);
        ${captionDeclarations}
        min-width: 0;
      }
      .routing wa-icon {
        font-size: var(--font-size-caption);
        flex-shrink: 0;
      }
      .routing .routing-target {
        min-width: 0;
        ${truncateDeclarations}
      }
      .routing .routing-parent,
      .routing .routing-parent::part(base) {
        font-size: inherit;
        white-space: nowrap;
      }

      .composer {
        display: flex;
        flex-direction: column;
        gap: var(--wa-space-2xs);
        min-width: 0;
        padding: var(--wa-space-s);
        border: var(--border-thin) solid var(--wa-form-control-border-color);
        border-radius: var(--panel-radius);
        background: var(--wa-form-control-background-color);
        box-shadow: var(--surface-edge-highlight);
        transition:
          border-color var(--transition-fast),
          box-shadow var(--transition-fast);
      }
      .composer:focus-within {
        ${fieldFocusDeclarations}
      }
      .tools .action-icon-button {
        --control-size: var(--height-control);
      }

      /* A plain native textarea: the card draws the one focus
         ring, so the field carries no chrome of its own (scoped, to out-rank
         the shared :focus-visible ring) and grows between the two heights. */
      .composer textarea {
        --textarea-min-height: calc(2lh + 2 * var(--wa-space-2xs));
        --textarea-max-height: clamp(var(--textarea-min-height), 24vh, 200px);
        display: block;
        width: 100%;
        min-width: 0;
        margin: 0;
        border: 0;
        outline: none;
        background: transparent;
        color: inherit;
        resize: none;
        ${growingTextareaDeclarations}
        padding: var(--wa-space-2xs);
        font-family: var(--font-family);
        font-size: var(--font-size-reading);
        line-height: var(--line-height-normal);
      }
      textarea::placeholder {
        color: var(--color-text-secondary);
      }
      .composer:not(.is-compact) textarea {
        --textarea-max-height: clamp(var(--textarea-min-height), 32vh, 240px);
      }

      .pasted {
        display: flex;
        flex-wrap: wrap;
        gap: var(--wa-space-2xs);
        padding-inline: var(--wa-space-2xs);
      }
      .pasted img {
        block-size: 3lh;
        max-inline-size: 100%;
        border: var(--border-thin) solid var(--color-border);
        border-radius: var(--control-radius);
      }

      .row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--wa-space-3xs);
        min-width: 0;
      }
      .tools {
        margin-inline-start: auto;
        display: flex;
        align-items: center;
        flex: 0 0 auto;
        gap: var(--wa-space-3xs);
      }
      .chips {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: var(--wa-space-2xs);
        min-width: 0;
        /* The first chip's label, not its fill, starts under the text. */
        margin-inline-start: calc(
          -1 * (var(--wa-space-xs) + var(--border-thin))
        );
        /* Wrap the tools only when the model name would be unreadable. */
        flex: 1 1 9em;
      }
      .recording::part(base) {
        color: var(--color-error);
      }
      queued-follow-ups {
        display: block;
        min-width: 0;
        margin-bottom: var(--wa-space-2xs);
      }

      @container (width > 440px) {
        .composer:not(.is-compact) textarea {
          --textarea-min-height: calc(3lh + 2 * var(--wa-space-2xs));
        }
      }
      @container (width <= 340px) {
        .composer {
          padding: var(--wa-space-xs);
        }
        .tools .action-icon-button {
          --control-size: var(--height-control-compact);
        }
      }
    `,
  ];

  @property({ attribute: false }) run: RunView | null = null;
  @property({ attribute: false }) parent?: RunView;
  /** The session `run` is in; absent on the launcher. */
  @property({ attribute: false })
  snapshots?: Signal.State<SessionView | null>;
  @property({ attribute: false }) surface!: Surface;
  @property({ attribute: false }) host: HostSnapshot | null = null;

  @state() private announcement = '';

  @query('textarea') private textArea?: HTMLTextAreaElement;

  /** Long pastes this composer shows as one chip each, by chip. The draft
   *  holds each paste in full, so a send, a saved draft and a reload take
   *  nothing from here: only the field's text is shorter. */
  private readonly folds = new Map<string, string>();
  private pasteCount = 0;

  private get compact(): boolean {
    return this.run !== null;
  }

  private get draft(): FollowUpDraft {
    const run = this.run;
    if (!run) return EMPTY_DRAFT;
    return runDraft(this.surface, run.id);
  }

  private get text(): string {
    if (this.compact) return this.draft.text;
    return this.surface.launch.instruction;
  }

  /** The agent's guess at the next message, while the field offers it: the
   *  run's last turn ended with one, nothing waits behind it and the draft
   *  is empty. */
  private get suggestion(): string | null {
    const run = this.run;
    if (!run || run.queuedFollowUps.length > 0) return null;
    if (this.draft.text !== '' || this.draft.images.length > 0) return null;
    return run.suggestedFollowUp;
  }

  private get recordingTarget(): RunId | 'launch' {
    return this.run?.id ?? 'launch';
  }

  private get recording(): boolean {
    return this.host?.recordingTarget === this.recordingTarget;
  }

  private setText(shown: string, images = this.draft.images): void {
    const run = this.run;
    let text = this.unfold(shown);
    if (!run) {
      this.setLaunch({ instruction: text });
      return;
    }
    if (images.length > 0) {
      const edit = renumberImageChips(text, images);
      images = edit.images;
      text = edit.rewrite(text);
      for (const [chip, content] of this.folds)
        this.folds.set(chip, edit.rewrite(content));

      // The caret counts the visible characters. A long paste contributes
      // only its short label, even when an image inside it changes number.
      const field = this.textArea;
      const value = edit.rewrite(shown);
      if (field && value !== shown) {
        const cursor = edit.rewrite(
          shown.slice(0, field.selectionStart),
        ).length;
        field.value = value;
        field.setSelectionRange(cursor, cursor);
      }
    }
    this.dispatchEvent(
      SessionUiEvents.surface({
        kind: 'draft',
        runId: run.id,
        patch: { text, images },
      }),
    );
  }

  /** The draft as the field shows it: each long paste as its chip. */
  private fold(text: string): string {
    for (const [chip, pasted] of this.folds)
      text = text.replace(pasted, () => chip);
    return text;
  }

  /** The draft the field's text stands for: each chip as its paste. A chip
   *  the user deleted or broke takes its paste with it. */
  private unfold(shown: string): string {
    for (const [chip, pasted] of this.folds) {
      if (shown.includes(chip)) shown = shown.replace(chip, () => pasted);
      else this.folds.delete(chip);
    }
    return shown;
  }

  /** The draft with `insert` at the cursor, or at its end without a field. */
  private inserted(insert: string): string {
    const target = this.textArea;
    if (!target || !this.isConnected) return `${this.fold(this.text)}${insert}`;
    // setRangeText fires no input event, so the caller sets the draft.
    target.setRangeText(
      insert,
      target.selectionStart,
      target.selectionEnd,
      'end',
    );
    return target.value;
  }

  private handleInput = (event: Event): void => {
    if (event.target instanceof HTMLTextAreaElement) {
      this.setText(event.target.value);
    }
  };

  private handleKeydown = (event: KeyboardEvent): void => {
    if (event.target instanceof HTMLTextAreaElement) {
      const target = event.target;
      if (
        (event.key === 'Backspace' || event.key === 'Delete') &&
        target.selectionStart === target.selectionEnd
      ) {
        const edit = deleteImageChip(
          target.value,
          target.selectionStart,
          event.key === 'Backspace' ? 'backward' : 'forward',
          (reference) =>
            this.draft.images.some((image) => image.reference === reference),
        );
        if (edit) {
          event.preventDefault();
          target.value = edit.value;
          target.setSelectionRange(edit.cursor, edit.cursor);
          this.setText(edit.value);
          return;
        }
      }
    }
    if (
      event.key === 'Tab' &&
      !event.isComposing &&
      !(event.shiftKey || event.altKey || event.ctrlKey || event.metaKey)
    ) {
      // Tab takes the offered message into the draft, where it is edited
      // or sent as any typed one; without an offer it moves focus on.
      const suggestion = this.suggestion;
      if (suggestion === null) return;
      event.preventDefault();
      this.setText(suggestion);
      return;
    }
    if (!isCommitEnter(event) || event.shiftKey) return;
    event.preventDefault();
    this.send();
  };

  /** Send is the root's decision (`SessionSurfaces.submit`): the same one
   *  the run accelerator reaches, so the two cannot diverge. */
  private send = (): void => {
    this.dispatchEvent(SessionUiEvents.submit());
  };

  private polish = (): void => {
    const text = this.text.trim();
    if (text === '') return;
    this.dispatchEvent(SessionUiEvents.host({ kind: 'polish', text }));
  };

  private toggleRecording = (): void => {
    this.dispatchEvent(
      SessionUiEvents.host({
        kind: 'record',
        action: this.recording
          ? { kind: 'stop' }
          : { kind: 'start', target: this.recordingTarget },
      }),
    );
  };

  private attach = (): void => {
    this.dispatchEvent(
      SessionUiEvents.host({ kind: 'pickFiles', fileType: 'media' }),
    );
  };

  private handlePaste = async (event: ClipboardEvent): Promise<void> => {
    const files = clipboardImageFiles(event);
    // The field keeps line ends as "\n", and so does the draft.
    const pasted = (
      event.clipboardData?.getData('text/plain') ?? ''
    ).replaceAll('\r\n', '\n');
    const lines = pasted.trimEnd().split('\n').length;
    const size =
      lines > LONG_PASTE.lines
        ? formatResultCount(lines, 'line')
        : formatResultCount(pasted.length, 'character');
    const long =
      lines > LONG_PASTE.lines || pasted.length > LONG_PASTE.characters;
    if (files.length === 0 && !long) return;
    event.preventDefault();
    let pastedText = pasted;
    if (long) {
      pastedText = pastedTextChip(++this.pasteCount, size);
      this.folds.set(pastedText, pasted);
    }
    if (files.length === 0) {
      this.setText(this.inserted(pastedText));
      this.announcement = `Pasted ${size} as one chip, sent in full.`;
      return;
    }
    const reads = await Promise.all(
      files.map(async ({ file, type }) => ({
        type,
        read: await readFileAsBase64(file),
      })),
    );
    const added = [];
    const failures: string[] = [];
    const used = imageChips(this.text + pasted);
    let imageNumber = 1;
    for (const { type, read } of reads) {
      if (read.ok) {
        imageNumber = nextImageNumber(used, imageNumber);
        added.push({
          name: generatePastedImageName(getExtensionFromMimeType(type)),
          reference: imageChip(imageNumber++),
          base64: read.base64,
          type,
        });
      } else {
        failures.push(`${type}: ${read.error.message}`);
      }
    }
    // The paste was taken over above, so its text goes in even when every
    // image failed: otherwise the failure would also cost the typed text.
    const chips = added.map(({ reference }) => reference).join(' ');
    const boundary =
      chips !== '' &&
      pastedText &&
      !pastedText.endsWith(' ') &&
      !pastedText.endsWith('\n')
        ? ' '
        : '';
    const insert = `${pastedText}${boundary}${chips}`;
    // The draft holds each image's chip now and its stored path once the
    // host answers (`sessionSurfaces.applyHostOutcome`).
    const pending = added.map(({ name, reference, type, base64 }) => ({
      name,
      reference,
      path: null,
      preview: `data:${type};base64,${base64}`,
    }));
    // An empty insert (every image failed, no text) leaves the draft be.
    if (insert !== '')
      this.setText(this.inserted(insert), [...this.draft.images, ...pending]);
    for (const { name, base64 } of added) {
      this.dispatchEvent(
        SessionUiEvents.host({
          kind: 'savePastedImage',
          fileName: name,
          base64,
        }),
      );
    }
    const attached =
      added.length === 1
        ? 'Image attached.'
        : `${added.length} images attached.`;
    if (failures.length === 0) {
      this.announcement = attached;
      return;
    }
    const skipped =
      failures.length === 1
        ? 'a pasted image'
        : `${failures.length} of ${files.length} pasted images`;
    const reason = `Couldn't attach ${skipped} (${failures.join('; ')}).`;
    this.dispatchEvent(
      SessionUiEvents.surface({ kind: 'reportError', reason }),
    );
    this.announcement = added.length > 0 ? `${attached} ${reason}` : reason;
  };

  private replyToParent(parentId: RunId): void {
    const run = this.run;
    if (!run) return;
    const draft = this.draft;
    this.dispatchEvent(
      SessionUiEvents.surface({
        kind: 'draft',
        runId: parentId,
        patch: draft,
      }),
    );
    this.dispatchEvent(
      SessionUiEvents.surface({
        kind: 'draft',
        runId: run.id,
        patch: EMPTY_DRAFT,
      }),
    );
    this.dispatchEvent(
      SessionUiEvents.surface({ kind: 'select', runId: parentId }),
    );
  }

  private setLaunch(patch: Partial<Surface['launch']>): void {
    this.dispatchEvent(SessionUiEvents.surface({ kind: 'launch', patch }));
  }

  /** The launcher's chips beside its model; a follow-up has none, since its
   *  run's directory is set. Open on a proposal, the form approves another
   *  run's launch, so that run's directory applies and only the model is
   *  offered. */
  private chipMenus(): ChipMenu[] {
    const launch = this.surface.launch;
    const host = this.host;
    if (this.run || !host) return [];
    if (this.surface.shown._tag === 'Proposal') return [];
    return launcherChipMenus(launch, host, {
      setLaunch: (patch) => this.setLaunch(patch),
      openPlugins: () =>
        this.dispatchEvent(
          SessionUiEvents.host({ kind: 'openSettings', target: 'plugins' }),
        ),
    });
  }

  /**
   * The model choice: the launch's, or the run's own, which a pick changes
   * from the run's next model call. A run with no model of its own (a
   * process) has none to choose.
   */
  private renderModelPicker(): TemplateResult | typeof nothing {
    const host = this.host;
    const run = this.run;
    if (!host) return nothing;
    const { launch } = this.surface;
    const { name, plugin } =
      run?.identity.kind === 'agent' && run.identity.tool !== undefined
        ? externalAgentOf(run.identity.tool)
        : { name: run === null ? launch.agent : '', plugin: undefined };
    const agent = name
      ? host.agents.find(
          (item) =>
            item.name === name &&
            (plugin === undefined || item.plugin === plugin),
        )
      : undefined;
    if (name && !agent) return nothing;
    const selected = run
      ? run.model
      : agent
        ? (launch.agentModels[agent.name] ?? agent.defaultModel)
        : launch.model;
    if (selected == null) return nothing;
    return html`<model-picker
      .agent=${agent}
      .options=${host.modelOptions}
      .selected=${selected}
      @model-pick=${(event: CustomEvent<string>) => {
        if (
          host.project.bot &&
          !agent &&
          (run
            ? run.launch === null && run.identity.kind === 'agent'
            : !launch.chat && this.surface.shown._tag !== 'Proposal')
        ) {
          this.dispatchEvent(
            SessionUiEvents.host({
              kind: 'setBotModel',
              runId: run?.id,
              model: event.detail,
            }),
          );
        } else if (run === null) {
          this.setLaunch(
            agent
              ? {
                  agentModels: {
                    ...launch.agentModels,
                    [agent.name]: event.detail,
                  },
                }
              : { model: event.detail },
          );
        } else
          this.dispatchEvent(
            SessionUiEvents.runtime({
              kind: 'run.model',
              runId: run.id,
              model: event.detail,
            }),
          );
      }}
    ></model-picker>`;
  }

  private renderChip(menu: ChipMenu): TemplateResult {
    const trigger = renderChipTrigger({
      id: menu.id,
      slot: 'trigger',
      title: menu.title,
      label: menu.label,
      icon: menu.icon,
    });
    return html`<wa-dropdown placement="top-start" @wa-select=${menu.onSelect}
        >${trigger.button} ${menu.items}</wa-dropdown
      >${trigger.tooltip}`;
  }

  private renderChips(): TemplateResult {
    return html`<div class="chips">
      ${this.renderModelPicker()}
      ${this.chipMenus().map((menu) => this.renderChip(menu))}
    </div>`;
  }

  /** Where a follow-up goes, shown only when there is a choice: a parent
   *  that takes one too (`acceptsFollowUp`, the rule that mounts this
   *  composer on a run). A top-level run's name is already in the header,
   *  and a parent that takes none (a background script run has no chat)
   *  leaves nothing to choose. */
  private renderRouting(run: RunView): TemplateResult | typeof nothing {
    const { parent } = this;
    if (parent === undefined || !acceptsFollowUp(parent)) return nothing;
    return html`<div class="routing">
      ${waIcon('reply')}
      <span class="routing-target">Your message goes to ${run.label}</span>
      ${factDot()}
      ${renderLabeledActionButton({
        text: `reply to ${parent.label} instead`,
        kind: 'link',
        className: 'routing-parent',
        onClick: () => this.replyToParent(parent.id),
      })}
    </div>`;
  }

  /** Show the picture behind each reference. Removing its last occurrence
   *  from the text removes the picture. */
  private renderPastedImages(): TemplateResult | typeof nothing {
    const pasted = this.draft.images.filter((image) => 'preview' in image);
    if (pasted.length === 0) return nothing;
    return html`<wa-lightbox class="pasted">
      ${pasted.map(
        (image) =>
          html`<wa-lightbox-item src=${image.preview} alt=${image.reference}
            ><img src=${image.preview} alt=${image.reference}
          /></wa-lightbox-item>`,
      )}
    </wa-lightbox>`;
  }

  override render(): TemplateResult | typeof nothing {
    const run = this.run;
    const compact = run !== null;
    const recording = this.recording;
    // A paste announcement can render before its draft arrives. Guard the
    // field by run and text so that render cannot move the caret to the end.
    const text = this.text;
    const hasText = text.trim() !== '';
    // Send and Cmd+Alt+E share `canSendFollowUp`; the launcher needs text.
    const canSend = run ? canSendFollowUp(run, this.draft) : hasText;
    let sendLabel = compact ? 'Send follow-up' : 'Start task';
    if (!compact && this.surface.shown._tag === 'Proposal')
      sendLabel = 'Approve';
    const sending = this.surface.sending.has(run?.id ?? 'launch');
    const suggestion = this.suggestion;
    let placeholder = compact ? 'Follow-up' : 'Ask TeXRA…';
    if (suggestion !== null) placeholder = `${suggestion}  (Tab)`;

    return html`
      ${run ? this.renderRouting(run) : nothing}
      ${
        // An empty list would still take the column's gap.
        run && run.queuedFollowUps.length > 0
          ? html`<queued-follow-ups
              .run=${run}
              .snapshots=${this.snapshots}
              .bot=${this.host?.project.bot ? this.host.project.name : undefined}
              @runtime-request=${() => this.textArea?.focus()}
            ></queued-follow-ups>`
          : nothing
      }
      <div
        class=${classMap({
          composer: true,
          'is-compact': compact,
          'has-text': hasText || this.draft.images.length > 0,
        })}
      >
        <label for="composer-text" class="visually-hidden"
          >${compact ? 'Follow-up message' : 'Instruction'}</label
        >
        ${this.renderPastedImages()}
        <textarea
          id="composer-text"
          name=${compact ? 'follow-up-message' : 'instruction'}
          placeholder=${placeholder}
          rows="2"
          autocomplete="off"
          spellcheck="true"
          aria-describedby="composer-text-hint"
          .value=${guard([run?.id, text], () => live(this.fold(text)))}
          @input=${this.handleInput}
          @keydown=${this.handleKeydown}
          @paste=${this.handlePaste}
        ></textarea>
        <div id="composer-text-hint" class="visually-hidden">
          Press Enter to send or Shift+Enter for a new line. Paste images to
          attach them. A long paste shows as one chip and is sent in full.
          ${
            suggestion === null
              ? nothing
              : 'The field shows a suggested next message. Press Tab to put it in the field.'
          }
        </div>
        <div class="row">
          ${this.renderChips()}
          <span class="tools"
            >${renderIconActionButton({
              id: 'composer-polish',
              icon: 'wand-magic-sparkles',
              label: 'Polish',
              tooltip: 'Polish with AI',
              busy: this.surface.polishing.has(run?.id ?? 'launch'),
              disabled: !hasText,
              onClick: this.polish,
            })}
            ${renderIconActionButton({
              id: 'composer-record',
              icon: recording ? ACTION_ICON.stop : 'microphone',
              label: recording ? 'Stop recording' : 'Dictate',
              className: recording ? 'recording' : '',
              onClick: this.toggleRecording,
            })}
            ${
              // The picker fills the launcher's media list; a follow-up
              // attaches by pasting, which the host stores for it.
              compact
                ? nothing
                : renderIconActionButton({
                    id: 'composer-attach',
                    icon: 'file-circle-plus',
                    label: 'Attach',
                    tooltip: 'Attach media files',
                    onClick: this.attach,
                  })
            }
            ${renderIconActionButton({
              id: 'composer-send',
              icon: 'arrow-up',
              label: sendLabel,
              className: 'composer-primary-action',
              busy: sending,
              disabled: !canSend || sending,
              onClick: this.send,
            })}</span
          >
        </div>
      </div>
      <div class="visually-hidden" role="status">${this.announcement}</div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'session-composer': SessionComposer;
  }
}
