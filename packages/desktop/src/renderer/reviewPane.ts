import '@awesome.me/webawesome/dist/components/tree/tree.js';
import '@awesome.me/webawesome/dist/components/tree-item/tree-item.js';
import './TexraDiffView';
import { html, render, type TemplateResult } from 'lit';
import { formatResultCount } from '@texra-ai/worldline/schemas';

import { DESKTOP_THEME_KIND, type Theme } from '@texra/shared/ipc';
import { buildLineChangeStats } from '@ui/progress/formatters/htmlBuilders';
import { renderEmptyMessage, renderEmptyState } from '@ui/wa/emptyState';
import { renderFilterField } from '@ui/wa/filterField';
import { matchesQuery } from '@ui/wa/listInteraction';

import { buildEditorTree, type EditorTreeNode } from './editorTree';
import { renderTreeRowLabel } from './fileTree';
import { WORKBENCH_KIND_META } from '../shared/desktopShellState';
import type { DesktopShowDiffMessage } from '../shared/desktopDiffMessages';
import './reviewPane.css';

interface ReviewPaneController {
  readonly element: HTMLElement;
  /** Drop every retained review, whatever opened it (the window closing). */
  clear(): void;
  /**
   * Drop the review `previewId` opened and no other, re-selecting one the
   * pane still holds (the same file's first) if it was the one on screen.
   * Reports whether the pane is now empty, which is when the Review tab has
   * nothing left to show.
   */
  close(previewId: string): boolean;
  open(payload: DesktopShowDiffMessage): void;
  setTheme(theme: Theme): void;
}

export function createReviewPane(): ReviewPaneController {
  const element = document.createElement('section');
  element.className = 'desktop-review-pane';
  const diffView = document.createElement('texra-diff-view');
  diffView.className = 'desktop-review-diff';

  // Keyed by `previewId`, the diff a close names, in the order they opened:
  // two pending edits of one file (parallel subagents) are two reviews, and
  // answering one never drops the other. The tree shows each path's newest.
  const entries = new Map<string, DesktopShowDiffMessage>();
  let selectedId: string | undefined;
  let filter = '';

  /** Each path's newest review, which is the one its tree entry shows. */
  function newestByPath(): Map<string, DesktopShowDiffMessage> {
    return new Map(
      [...entries.values()].map((entry) => [entry.displayPath, entry]),
    );
  }

  function visibleEntries(
    shown: Map<string, DesktopShowDiffMessage>,
  ): readonly DesktopShowDiffMessage[] {
    return [...shown.values()].filter((entry) =>
      matchesQuery(`${entry.displayPath} ${entry.title}`, filter),
    );
  }

  function select(entry: DesktopShowDiffMessage): void {
    selectedId = entry.previewId;
    diffView.originalText = entry.originalText;
    diffView.proposedText = entry.proposedText;
    diffView.language = entry.language;
    rerender();
  }

  // Every folder opens expanded; Web Awesome owns it after that. The tree
  // selects leaves only, so a folder row toggles and a file row picks its
  // review.
  function renderTree(
    shown: Map<string, DesktopShowDiffMessage>,
    nodes: readonly EditorTreeNode[],
  ): readonly TemplateResult[] {
    return nodes.map((node) => {
      if (node.kind === 'directory') {
        return html`
          <wa-tree-item
            class="desktop-editor-tree-row"
            data-kind="directory"
            title=${node.path}
            expanded
          >
            ${renderTreeRowLabel(node)} ${renderTree(shown, node.children)}
          </wa-tree-item>
        `;
      }
      const entry = shown.get(node.path);
      if (!entry) return html``;
      return html`
        <wa-tree-item
          class="desktop-editor-tree-row"
          data-kind="file"
          data-preview-id=${entry.previewId}
          title=${entry.displayPath}
          .selected=${entry.previewId === selectedId}
        >
          ${renderTreeRowLabel(node)}
        </wa-tree-item>
      `;
    });
  }

  function selectFromRow(row: HTMLElement | undefined): void {
    const entry = row?.dataset.previewId
      ? entries.get(row.dataset.previewId)
      : undefined;
    if (entry) select(entry);
  }

  function clearEntries(): void {
    entries.clear();
    selectedId = undefined;
    rerender();
  }

  function rerender(): void {
    if (entries.size === 0) {
      // Nothing to count, filter, or pick: one explanation, not a zeroed
      // toolbar beside an empty file list.
      render(
        renderEmptyState({
          icon: WORKBENCH_KIND_META.review.icon,
          title: 'No changes to review',
          body: 'When an agent proposes edits to your files, the diffs appear here.',
          headingTag: 'h3',
          className: 'desktop-review-empty',
        }),
        element,
      );
      return;
    }
    const shown = newestByPath();
    const visible = visibleEntries(shown);
    const selected = selectedId ? entries.get(selectedId) : undefined;
    let additions = 0;
    let deletions = 0;
    for (const entry of shown.values()) {
      additions += entry.additions;
      deletions += entry.deletions;
    }
    render(
      html`
        <header class="desktop-review-toolbar">
          <div class="desktop-review-summary">
            <strong class="truncate"
              >${selected?.title ?? 'Review changes'}</strong
            >
            ${buildLineChangeStats({ added: additions, removed: deletions })}
          </div>
          <span class="desktop-review-file-count">
            ${formatResultCount(shown.size, 'file')}
          </span>
        </header>
        <div class="desktop-review-layout">
          <main class="desktop-review-editor">
            ${
              selected
                ? diffView
                : renderEmptyState({
                    icon: WORKBENCH_KIND_META.review.icon,
                    title: 'Select a file to see its changes',
                    headingTag: 'h3',
                    className: 'desktop-review-empty',
                  })
            }
          </main>
          <aside class="desktop-review-sidebar" aria-label="Changed files">
            ${renderFilterField({
              label: 'Filter changed files',
              placeholder: 'Filter files…',
              value: filter,
              onInput: (value) => {
                filter = value;
                rerender();
              },
            })}
            ${
              visible.length > 0
                ? html`
                    <wa-tree
                      class="desktop-editor-tree-list desktop-review-tree"
                      selection="leaf"
                      @wa-selection-change=${(
                        event: CustomEvent<{ selection: HTMLElement[] }>,
                      ) => selectFromRow(event.detail.selection.at(-1))}
                    >
                      ${renderTree(
                        shown,
                        buildEditorTree(
                          visible.map((entry) => entry.displayPath),
                        ),
                      )}
                    </wa-tree>
                  `
                : renderEmptyMessage('No matching files')
            }
          </aside>
        </div>
      `,
      element,
    );
  }

  diffView.hostTheme = DESKTOP_THEME_KIND.DARK;
  rerender();

  return {
    element,
    clear: clearEntries,
    close(previewId) {
      const closed = entries.get(previewId);
      entries.delete(previewId);
      if (closed && selectedId === previewId) {
        // The diff on screen went with the close. Show the same file's other
        // pending review if there is one, else any the pane still holds,
        // rather than blanking a review nobody dismissed.
        selectedId = undefined;
        const shown = newestByPath();
        const next = shown.get(closed.displayPath) ?? [...shown.values()][0];
        if (next) select(next);
      }
      rerender();
      return entries.size === 0;
    },
    open(payload) {
      // Re-inserted, so a preview opened again is its path's newest.
      entries.delete(payload.previewId);
      entries.set(payload.previewId, payload);
      select(payload);
    },
    setTheme(nextTheme) {
      diffView.hostTheme = nextTheme;
    },
  };
}
