/**
 * The new-task composer's attachments: the one home for attaching files to
 * a chat. It wraps the composer, so a file dropped on the
 * composer attaches, and it lists what is attached under it as removable
 * chips. The composer's paperclip fills the same list. A document task keeps
 * its Input/Context groups in the launcher's file section instead.
 */

import { getBasename } from '@texra-ai/worldline/schemas';
import { css, html, LitElement, nothing, type TemplateResult } from 'lit';
import { customElement, property } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { repeat } from 'lit/directives/repeat.js';

import { isGeneratedImageName } from '@texra/shared/utils/pastedImageName';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { designTokens } from '@ui/styles';
import { dropTargetStyles } from '@ui/styles/commonViewStyles';
import { buttonStyles, truncateDeclarations } from '@ui/styles/controlStyles';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import { waIcon } from '@ui/wa/webAwesomeIcons';

import { FileDropController, postDroppedFiles } from '../fileDropHandler';

@customElement('launch-attachments')
export class LaunchAttachments extends LitElement {
  static override styles = [
    designTokens,
    buttonStyles,
    dropTargetStyles,
    css`
      :host {
        display: block;
      }
      .drop {
        border-radius: var(--border-radius-large);
      }
      .files {
        display: flex;
        flex-wrap: wrap;
        gap: var(--wa-space-3xs);
        /* Flush with the composer card's own inline padding. */
        padding: 0 var(--wa-space-xs) var(--wa-space-xs);
      }
      .file {
        display: inline-flex;
        align-items: center;
        gap: var(--wa-space-3xs);
        box-sizing: border-box;
        max-width: min(100%, 28ch);
        min-width: 0;
        padding: 0 0 0 var(--wa-space-2xs);
        border: var(--border-thin) solid var(--color-border);
        border-radius: var(--wa-border-radius-pill);
        font-size: var(--font-size-sm);
        color: var(--color-text-secondary);
      }
      .file > :is(wa-icon, wa-button) {
        flex: none;
      }
      .name {
        ${truncateDeclarations}
      }
    `,
  ];

  /** The launcher's media list; empty for a document task. */
  @property({ attribute: false }) files: readonly string[] = [];

  private readonly fileDrop = new FileDropController(this, (paths) =>
    postDroppedFiles(this, paths, 'media'),
  );

  private detach(file: string): void {
    this.dispatchEvent(
      SessionUiEvents.surface({
        kind: 'launch',
        patch: { mediaFiles: this.files.filter((entry) => entry !== file) },
      }),
    );
  }

  override render(): TemplateResult {
    // Drag events from the slotted composer bubble through the slot, so the
    // whole composer is the drop target.
    let images = 0;
    return html`<div
      class=${classMap({ drop: true, 'is-drag-active': this.fileDrop.isDragActive })}
      @dragenter=${this.fileDrop.handleDragEnter}
      @dragover=${this.fileDrop.handleDragOver}
      @dragleave=${this.fileDrop.handleDragLeave}
      @drop=${this.fileDrop.handleDrop}
    >
      <slot></slot>${
        this.files.length === 0
          ? nothing
          : html`<div class="files" role="list" aria-label="Attached files">
              ${repeat(
                this.files,
                (file) => file,
                (file, index) => {
                  const name = getBasename(file);
                  const pasted = isGeneratedImageName(name);
                  const label = pasted ? 'Image ' + ++images : name;
                  return html`<span class="file" role="listitem" title=${file}>
                    ${waIcon(pasted ? 'image' : 'file')}
                    <span class="name">${label}</span>
                    ${renderIconActionButton({
                      id: 'launch-attachment-remove-' + index,
                      icon: ACTION_ICON.dismiss,
                      label: 'Remove ' + name,
                      tooltip: 'Remove ' + label,
                      size: 's',
                      onClick: () => this.detach(file),
                    })}</span
                  >`;
                },
              )}
            </div>`
      }
    </div>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'launch-attachments': LaunchAttachments;
  }
}
