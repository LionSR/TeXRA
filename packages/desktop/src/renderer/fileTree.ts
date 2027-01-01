// The project's file tree: the folders of the working directory, each listed
// from the main process when it is first opened. A file row asks the workbench
// to open it; the workbench owns the editor tabs.

// Third-party imports
import '@awesome.me/webawesome/dist/components/tree/tree.js';
import WaTreeItem from '@awesome.me/webawesome/dist/components/tree-item/tree-item.js';
import { Effect, Fiber, FiberMap, type ManagedRuntime, Result } from 'effect';
import { html, render, type TemplateResult } from 'lit';
import { repeat } from 'lit/directives/repeat.js';

// Local imports - file tree
import { ACTION_ICON } from '@ui/copy/actionIcons';
import { renderNotice } from '@ui/wa/notice';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import { renderEmptyState } from '@ui/wa/emptyState';
import { renderLoadingState } from '@ui/wa/loadingState';
import { renderToneLine } from '@ui/wa/statusIcons';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { WORKBENCH_KIND_META } from '../shared/desktopShellState';
import { componentScope } from './componentScope';
import type { EditorPaneError } from './editorPane';
import {
  buildEditorDirectoryEntries,
  type EditorTreeEntry,
  type EditorFileEntry,
} from './editorTree';

interface FileTreeCallbacks {
  /** Lists the direct children of one workspace directory. */
  listFiles(
    directory: string,
  ): Effect.Effect<readonly EditorFileEntry[], EditorPaneError>;
  /** A file row was activated: the workbench opens or focuses its tab. */
  onRequestOpen(path: string): void;
  onError(error: unknown): void;
}

/** A tree row's icon and name. A folder carries both of its icons and the
 *  stylesheet shows the one its row's `expanded` state names. */
export function renderTreeRowLabel(node: {
  readonly kind: 'directory' | 'file';
  readonly name: string;
}): TemplateResult {
  return html`
    <span class="desktop-editor-tree-icon"
      >${
        node.kind === 'directory'
          ? html`${waIcon('folder')}${waIcon('folder-open')}`
          : waIcon(WORKBENCH_KIND_META.editor.icon)
      }</span
    >
    <span class="desktop-editor-tree-label truncate">${node.name}</span>
  `;
}

export function createFileTree(
  runtime: ManagedRuntime.ManagedRuntime<never, never>,
  callbacks: FileTreeCallbacks,
) {
  const element = document.createElement('div');
  element.className = 'desktop-editor-tree';

  const {
    value: listings,
    logDefect,
    run,
    dispose,
  } = componentScope(
    runtime,
    callbacks.onError,
    FiberMap.make<string, void, never>(),
  );

  /** Directories are filtered here rather than marked `disabled`: a disabled
   *  `wa-tree-item` cannot be reached by keyboard. */
  function requestOpenFromRow(row: HTMLElement | null | undefined): void {
    if (row?.dataset.kind === 'file' && row.dataset.path)
      callbacks.onRequestOpen(row.dataset.path);
  }

  function treeTemplate(entries: readonly EditorTreeEntry[]): TemplateResult {
    if (entries.length === 0) {
      return renderEmptyState({
        icon: WORKBENCH_KIND_META.files.icon,
        title: 'No files found in this project.',
        headingTag: 'h3',
        className: 'is-compact',
      });
    }
    return html`
      <div class="desktop-editor-tree-header">
        ${renderIconActionButton({
          id: 'editor-tree-refresh',
          icon: ACTION_ICON.refresh,
          label: 'Refresh file list',
          onClick: () => void refresh(),
        })}
      </div>
      <wa-tree
        class="desktop-editor-tree-list"
        selection="leaf"
        @wa-selection-change=${(
          event: CustomEvent<{ selection: HTMLElement[] }>,
        ) => requestOpenFromRow(event.detail.selection.at(-1))}
        @wa-lazy-load=${handleLazyLoad}
        @click=${{ capture: true, handleEvent: handleTreeClick }}
      >
        ${treeRows(entries)}
      </wa-tree>
    `;
  }

  /** `wa-tree` reports only a changed selection, and a row stays selected
   *  after its editor tab closed: a click on the selected row, captured before
   *  the tree changes the selection, opens it again. */
  function handleTreeClick(event: MouseEvent): void {
    if (!(event.target instanceof Element)) return;
    const row = event.target.closest<HTMLElement>('wa-tree-item');
    if (row?.hasAttribute('selected')) requestOpenFromRow(row);
  }

  function handleLazyLoad(event: Event): void {
    const row = event.target;
    if (row instanceof WaTreeItem && row.lazy) {
      void run(Effect.asVoid(loadDirectory(row)));
    }
  }

  /** Keyed by path, so a folder keeps its row and what is open in it when
   *  the listing around it changes. */
  const treeRows = (entries: readonly EditorTreeEntry[]) =>
    repeat(entries, ({ kind, path }) => `${kind}:${path}`, treeNodeTemplate);

  function treeNodeTemplate(node: EditorTreeEntry): TemplateResult {
    return html`
      <wa-tree-item
        class="desktop-editor-tree-row"
        data-path=${node.path}
        data-kind=${node.kind}
        .lazy=${node.kind === 'directory'}
        title=${node.path}
      >
        ${renderTreeRowLabel(node)}
      </wa-tree-item>
    `;
  }

  /** List one directory, and again the folders opened in it. Lit appends a
   *  folder's children after its label; Web Awesome owns what is open. */
  function loadDirectory(
    folder?: WaTreeItem,
  ): Effect.Effect<Fiber.Fiber<void>> {
    const path = folder?.dataset.path ?? '';
    const target = folder ?? element;
    const load = Effect.gen(function* () {
      if (folder?.lazy)
        render(
          html`<wa-tree-item class="desktop-editor-tree-status" disabled
            >Loading…</wa-tree-item
          >`,
          folder,
        );
      else if (!folder && !element.querySelector('wa-tree'))
        render(renderLoadingState('Loading project files…'), element);
      const result = yield* Effect.result(callbacks.listFiles(path));
      if (Result.isFailure(result)) {
        callbacks.onError(result.failure);
        render(
          folder
            ? html`<wa-tree-item class="desktop-editor-tree-status" disabled
                >${renderToneLine('danger', 'Could not load folder')}</wa-tree-item
              >`
            : renderNotice({
                tone: 'danger',
                role: 'alert',
                body: 'Could not list project files.',
              }),
          target,
        );
        return;
      }
      const entries = buildEditorDirectoryEntries(result.success);
      render(folder ? treeRows(entries) : treeTemplate(entries), target);
      if (folder) folder.lazy = false;
      const rows = (folder ?? element.querySelector('wa-tree'))?.children ?? [];
      for (const row of rows)
        if (
          row instanceof WaTreeItem &&
          row.dataset.kind === 'directory' &&
          (row.expanded || !row.lazy)
        )
          yield* loadDirectory(row);
    });
    return FiberMap.run(listings, path, logDefect(load));
  }

  /** Lists the tree again from disk. The folders open in it stay open. */
  const refresh = (): Promise<void> =>
    run(loadDirectory().pipe(Effect.flatMap(Fiber.await), Effect.asVoid));

  return { element, refresh, dispose };
}
