import '@awesome.me/webawesome/dist/components/tree/tree.js';
import '@awesome.me/webawesome/dist/components/tree-item/tree-item.js';
import './TexraDiffView';
import { Iterable } from 'effect';
import { html, type TemplateResult } from 'lit';
import { formatResultCount } from '@texra-ai/worldline/schemas';

import { DESKTOP_THEME_KIND, type Theme } from '@texra/shared/ipc';
import { monacoLanguageForPath } from '@ui/highlighting/languageForPath';
import { buildLineChangeStats } from '@ui/progress/formatters/htmlBuilders';
import { renderEmptyMessage, renderEmptyState } from '@ui/wa/emptyState';
import { renderFilterField } from '@ui/wa/filterField';
import { matchesQuery } from '@ui/wa/listInteraction';

import { buildEditorTree, type EditorTreeNode } from './editorTree';
import { renderTreeRowLabel } from './fileTree';
import { WORKBENCH_KIND_META } from '../shared/desktopShellState';
import type { DesktopShowDiffMessage } from '../shared/desktopDiffMessages';
import './reviewPane.css';

/** Keep pending edits for the project. Only a visible pane builds the tree and editor. */
export function createReviewPane(changed: () => void) {
  // Keyed by `previewId`, the diff a close names, in the order they opened:
  // two pending edits of one file (parallel subagents) are two reviews, and
  // answering one never drops the other. The tree shows each path's newest.
  const entries = new Map<string, DesktopShowDiffMessage>();
  let selectedPath: string | undefined;
  let filter = '';

  function select(path: string): void {
    selectedPath = path;
    changed();
  }

  // Every folder opens expanded; Web Awesome owns it after that. The tree
  // selects leaves only, so a folder row toggles and a file row picks its
  // path's review.
  function renderTree(
    nodes: readonly EditorTreeNode[],
    current: string,
  ): readonly TemplateResult[] {
    return nodes.map((node) =>
      node.kind === 'directory'
        ? html`
            <wa-tree-item
              class="desktop-editor-tree-row"
              data-kind="directory"
              title=${node.path}
              expanded
            >
              ${renderTreeRowLabel(node)} ${renderTree(node.children, current)}
            </wa-tree-item>
          `
        : html`
            <wa-tree-item
              class="desktop-editor-tree-row"
              data-kind="file"
              data-path=${node.path}
              title=${node.path}
              .selected=${node.path === current}
            >
              ${renderTreeRowLabel(node)}
            </wa-tree-item>
          `,
    );
  }

  function content(theme: Theme | undefined): TemplateResult {
    // Both the tree and the diff show the newest pending edit to each path.
    // Closing it reveals any earlier edit to that file.
    const shown = new Map<string, DesktopShowDiffMessage>();
    for (const entry of entries.values()) shown.set(entry.displayPath, entry);
    const selected =
      (selectedPath === undefined ? undefined : shown.get(selectedPath)) ??
      shown.values().next().value;
    if (!selected)
      return renderEmptyState({
        icon: WORKBENCH_KIND_META.review.icon,
        title: 'No changes to review',
        body: 'When an agent proposes edits to your files, the diffs appear here.',
        headingTag: 'h3',
        className: 'desktop-review-empty',
      });
    const visible = [...shown.values()].filter((entry) =>
      matchesQuery(`${entry.displayPath} ${entry.title}`, filter),
    );
    let additions = 0;
    let deletions = 0;
    for (const entry of shown.values()) {
      additions += entry.additions;
      deletions += entry.deletions;
    }
    return html`
      <header class="desktop-review-toolbar">
        <div class="desktop-review-summary">
          <strong class="truncate">${selected.title}</strong>
          ${buildLineChangeStats({ added: additions, removed: deletions })}
        </div>
        <span class="desktop-review-file-count">
          ${formatResultCount(shown.size, 'file')}
        </span>
      </header>
      <div class="desktop-review-layout">
        <main class="desktop-review-editor">
          <texra-diff-view
            class="desktop-review-diff"
            .originalText=${selected.originalText}
            .proposedText=${selected.proposedText}
            .language=${monacoLanguageForPath(selected.displayPath)}
            .hostTheme=${theme ?? DESKTOP_THEME_KIND.DARK}
          ></texra-diff-view>
        </main>
        <aside class="desktop-review-sidebar" aria-label="Changed files">
          ${renderFilterField({
            label: 'Filter changed files',
            placeholder: 'Filter files…',
            value: filter,
            onInput: (value) => {
              filter = value;
              changed();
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
                    ) => {
                      const path = event.detail.selection.at(-1)?.dataset.path;
                      if (path) select(path);
                    }}
                  >
                    ${renderTree(
                      buildEditorTree(
                        visible.map((entry) => entry.displayPath),
                      ),
                      selected.displayPath,
                    )}
                  </wa-tree>
                `
              : renderEmptyMessage('No matching files')
          }
        </aside>
      </div>
    `;
  }

  return {
    content,
    /** Close the tab only when its last preview has gone. */
    close(previewId: string) {
      const closed = entries.get(previewId);
      if (!closed) return entries.size === 0;
      entries.delete(previewId);
      if (
        closed.displayPath === selectedPath &&
        !Iterable.some(
          entries.values(),
          (edit) => edit.displayPath === selectedPath,
        )
      )
        selectedPath = entries.values().next().value?.displayPath;
      if (entries.size === 0) return true;
      changed();
      return false;
    },
    open(payload: DesktopShowDiffMessage) {
      // Re-inserted, so a preview opened again is its path's newest.
      entries.delete(payload.previewId);
      entries.set(payload.previewId, payload);
      select(payload.displayPath);
    },
  };
}
