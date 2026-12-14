import '@awesome.me/webawesome/dist/components/details/details.js';
import './TexraDiffView';
import { Iterable } from 'effect';
import { html, type TemplateResult } from 'lit';
import { styleMap } from 'lit/directives/style-map.js';
import { formatResultCount } from '@texra-ai/worldline/schemas';

import { DESKTOP_THEME_KIND, type Theme } from '@texra/shared/ipc';
import { buildLineChangeStats } from '@ui/progress/formatters/htmlBuilders';
import { renderLabeledActionButton } from '@ui/wa/actionButtons';
import { renderEmptyMessage, renderEmptyState } from '@ui/wa/emptyState';
import { renderFilterField } from '@ui/wa/filterField';
import { matchesQuery } from '@ui/wa/listInteraction';
import { waIcon } from '@ui/wa/webAwesomeIcons';

import { buildEditorTree, type EditorTreeNode } from './editorTree';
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

  function renderTree(
    nodes: readonly EditorTreeNode[],
    current: string,
    depth = 0,
  ): readonly TemplateResult[] {
    return nodes.map((node) => {
      if (node.kind === 'directory') {
        return html`
          <wa-details
            class="desktop-review-directory"
            style=${styleMap({ '--tree-depth': String(depth) })}
            icon-placement="start"
            open
          >
            <span slot="summary">
              ${waIcon('folder')}
              <span>${node.name}</span>
            </span>
            ${renderTree(node.children, current, depth + 1)}
          </wa-details>
        `;
      }
      return renderLabeledActionButton({
        kind: 'ghost',
        className: 'desktop-review-file is-row is-compact',
        icon: 'file-code',
        text: node.name,
        title: node.path,
        current: node.path === current,
        onClick: () => select(node.path),
      });
    });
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
            .language=${selected.language}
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
          <div class="desktop-review-tree">
            ${
              visible.length > 0
                ? renderTree(
                    buildEditorTree(visible.map((entry) => entry.displayPath)),
                    selected.displayPath,
                  )
                : renderEmptyMessage('No matching files')
            }
          </div>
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
