import {
  getBasename,
  normalizeFilePath,
  formatResultCount,
} from '@texra-ai/worldline/schemas';
import { String as Str } from 'effect';
import { LitElement, html, css, nothing, type TemplateResult } from 'lit';
import { customElement, property, query } from 'lit/decorators.js';
import { classMap } from 'lit/directives/class-map.js';
import { repeat } from 'lit/directives/repeat.js';

import '@awesome.me/webawesome/dist/components/tooltip/tooltip.js';

import type { SurfaceAction } from '@texra/shared/session/surface';
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { SessionUiEvents } from '@ui/progress/uiEvents';
import { SortableController } from '@ui/litControllers/SortableController';
import {
  FILE_GROUP_ICONS,
  LAUNCH_FILE_LISTS,
} from '@ui/copy/fileSelectConfigs';
import type { DocumentFileType } from '@texra/shared/launcher/fileTypes';
import { dropTargetStyles } from '@ui/styles/commonViewStyles';
import { designTokens } from '@ui/styles';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import { placeholderStyles, renderEmptyMessage } from '@ui/wa/emptyState';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { FileDropController, postDroppedFiles } from '../fileDropHandler';
import { fileSelectStyles } from '../fileSelectStyles';

@customElement('file-select-group')
export class FileSelectGroup extends LitElement {
  static override styles = [
    designTokens,
    ...fileSelectStyles,
    placeholderStyles,
    dropTargetStyles,
    css`
      :host {
        display: block;
      }

      .file-select {
        position: relative;
      }
    `,
  ];

  /** File type configuration */
  @property({ attribute: false }) type!: DocumentFileType;

  /** The group's selected files, in order (`Surface.launch`). */
  @property({ attribute: false }) files: readonly string[] = [];

  /** The rows' parent, present while there are files. */
  @query('.multiple-files-list [role="list"]')
  private fileListElement?: HTMLElement;

  private fileDrop = new FileDropController(this, (paths) =>
    postDroppedFiles(this, paths, this.type),
  );

  private sortableController = new SortableController(
    this,
    () => this.fileListElement,
    () => this.files,
    (result) => this.patchLaunch({ [this.listId]: result.items }),
  );

  private get listId() {
    return LAUNCH_FILE_LISTS[this.type];
  }

  /** A change to one of the launcher fields this group owns: its file list,
   *  or a toggle from one of its two config menus. */
  private patchLaunch(
    patch: Extract<SurfaceAction, { kind: 'launch' }>['patch'],
  ): void {
    this.dispatchEvent(SessionUiEvents.surface({ kind: 'launch', patch }));
  }

  private handleAddOpenedFiles(): void {
    this.dispatchEvent(
      SessionUiEvents.host({
        kind: 'addOpenedFiles',
        fileType: this.type,
      }),
    );
  }

  private handleEmptyFiles(): void {
    this.patchLaunch({ [this.listId]: [] });
  }

  private handleSelectMultipleFiles(): void {
    this.dispatchEvent(
      SessionUiEvents.host({ kind: 'pickFiles', fileType: this.type }),
    );
  }

  private removeFile(file: string): void {
    this.patchLaunch({
      [this.listId]: this.files.filter((entry) => entry !== file),
    });
  }

  /** Keyboard/touch counterpart to Sortable drag reordering (order is
   * semantic: the first input file is the primary input). Patches the same
   * launcher list as a drag. */
  private moveFile(index: number, direction: -1 | 1): void {
    const files = this.files;
    const target = index + direction;
    if (target < 0 || target >= files.length) {
      return;
    }
    this.patchLaunch({
      [this.listId]: files
        .toSpliced(index, 1)
        .toSpliced(target, 0, files[index]),
    });
  }

  private renderFileList(): TemplateResult {
    if (this.files.length === 0) {
      return renderEmptyMessage('No files selected. Add or drop files here.');
    }

    const movable = this.files.length > 1;
    return html`<div
      role="list"
      aria-label=${`${Str.capitalize(this.type)} files`}
    >
      ${repeat(
        this.files,
        (file) => file,
        (file, index) => {
          const display = this.formatFilePath(file);
          return html`
            <div
              class="file-item"
              role="listitem"
              data-path=${file}
              title=${file}
            >
              <span class="file-name">
                <bdi class="file-name-main" dir="auto">${display.name}</bdi>
                ${
                  display.folder
                    ? html`<span class="file-folder">
                        ${waIcon('folder')}
                        <bdi dir="auto">${display.folder}</bdi>
                      </span>`
                    : nothing
                }
              </span>
              ${
                movable
                  ? html`
                      ${renderIconActionButton({
                        id: `file-select-move-up-${index}`,
                        icon: 'arrow-up',
                        label: `Move ${file} up`,
                        tooltip: `Move up: ${file}`,
                        className: 'move-button',
                        disabled: index === 0,
                        onClick: () => this.moveFile(index, -1),
                      })}
                      ${renderIconActionButton({
                        id: `file-select-move-down-${index}`,
                        icon: 'arrow-down',
                        label: `Move ${file} down`,
                        tooltip: `Move down: ${file}`,
                        className: 'move-button',
                        disabled: index === this.files.length - 1,
                        onClick: () => this.moveFile(index, 1),
                      })}
                    `
                  : nothing
              }
              ${renderIconActionButton({
                id: `file-select-remove-${index}`,
                icon: ACTION_ICON.dismiss,
                label: `Remove ${file}`,
                tooltip: `Remove: ${file}`,
                className: 'remove-button',
                onClick: () => this.removeFile(file),
              })}
            </div>
          `;
        },
      )}
    </div>`;
  }

  private formatFilePath(file: string): { name: string; folder: string } {
    const normalized = normalizeFilePath(file);
    // getBasename returns a trailing substring of `normalized` (or the whole
    // string on the fallback), so the length difference can't go negative.
    const name = getBasename(normalized) || normalized;
    const folder = normalized.slice(0, normalized.length - name.length);
    return {
      name,
      folder: folder.replace(/\/$/, ''),
    };
  }

  override render(): TemplateResult {
    const { type } = this;
    const typeLabel = Str.capitalize(type);
    const labelId = `${this.listId}Label`;

    return html`
      <div
        class=${classMap({
          'file-select': true,
          'is-drag-active': this.fileDrop.isDragActive,
        })}
        role="group"
        aria-labelledby=${labelId}
        @dragenter=${this.fileDrop.handleDragEnter}
        @dragover=${this.fileDrop.handleDragOver}
        @dragleave=${this.fileDrop.handleDragLeave}
        @drop=${this.fileDrop.handleDrop}
      >
        <div class="file-select-header">
          <div class="file-select-label-group">
            <span class="file-select-icon" aria-hidden="true">
              ${waIcon(FILE_GROUP_ICONS[type])}
            </span>
            <span id=${labelId} class="file-select-label">${typeLabel}</span>
            <span class="file-select-count" role="status" aria-atomic="true">
              ${
                this.files.length === 0
                  ? nothing
                  : formatResultCount(this.files.length, 'file')
              }
            </span>
          </div>
          <div class="file-select-actions">
            ${renderIconActionButton({
              id: `addOpened${typeLabel}FilesButton`,
              // The editor's open documents; the plus beside it picks files.
              icon: 'file-lines',
              label: `Add opened files as ${type}`,
              onClick: this.handleAddOpenedFiles,
            })}
            ${renderIconActionButton({
              id: `empty${typeLabel}FilesButton`,
              icon: ACTION_ICON.dismiss,
              label: `Clear all ${type} files`,
              disabled: this.files.length === 0,
              onClick: this.handleEmptyFiles,
            })}
            ${renderIconActionButton({
              id: `select${typeLabel}FilesButton`,
              icon: ACTION_ICON.add,
              label: `Add ${type} files`,
              onClick: this.handleSelectMultipleFiles,
            })}
          </div>
        </div>
        <div id="${this.listId}Container" class="multiple-files-container">
          <div class="multiple-files-content">
            <div id=${this.listId} class="multiple-files-list">
              ${this.renderFileList()}
            </div>
          </div>
        </div>
        ${
          this.fileDrop.isDragActive
            ? html`<div class="drop-cue" aria-hidden="true">
                Drop ${type} files here
              </div>`
            : nothing
        }
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'file-select-group': FileSelectGroup;
  }
}
