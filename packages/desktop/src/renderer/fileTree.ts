// The project's file tree: the folders of the working directory, each listed
// from the main process when it is first opened. A file row asks the workbench
// to open it; the workbench owns the editor tabs.

import '@awesome.me/webawesome/dist/components/tree/tree.js';
import '@awesome.me/webawesome/dist/components/tree-item/tree-item.js';
import {
  Effect,
  Exit,
  Fiber,
  FiberHandle,
  FiberSet,
  type ManagedRuntime,
  Scope,
  Stream,
  SubscriptionRef,
} from 'effect';
import { html, nothing, render, type TemplateResult } from 'lit';

import { ACTION_ICON } from '@ui/copy/actionIcons';
import { renderIconActionButton } from '@ui/wa/actionButtons';
import { renderEmptyState } from '@ui/wa/emptyState';
import { renderLoadingState } from '@ui/wa/loadingState';
import { waIcon } from '@ui/wa/webAwesomeIcons';
import { WORKBENCH_KIND_META } from '../shared/desktopShellState';
import { renderNoticeCallout } from './editorFileNotice';
import type { EditorPaneError } from './editorPane';
import {
  buildEditorDirectoryEntries,
  type EditorDirectoryEntry,
  type EditorFileEntry,
} from './editorTree';

/** What the file tree shows, as one value: every change replaces it and
 *  the tree renders the new one. */
interface TreeState {
  readonly expanded: ReadonlySet<string>;
  /** Each folder the tree has asked to list, by path; the project's top
   *  level is `''`, absent until its first listing starts. */
  readonly folders: ReadonlyMap<string, FolderListing>;
}

/** Where one folder's listing stands. */
type FolderListing =
  | { readonly state: 'listing' }
  | {
      readonly state: 'loaded';
      readonly entries: readonly EditorDirectoryEntry[];
    }
  | { readonly state: 'failed' };

const FRESH_TREE: TreeState = { expanded: new Set(), folders: new Map() };

/** `set` with `key` present or absent. */
function withMember<K>(
  set: ReadonlySet<K>,
  key: K,
  present: boolean,
): ReadonlySet<K> {
  if (set.has(key) === present) return set;
  const next = new Set(set);
  if (present) next.add(key);
  else next.delete(key);
  return next;
}

interface FileTreeCallbacks {
  /** Lists the direct children of one workspace directory. */
  listFiles(
    directory: string,
  ): Effect.Effect<readonly EditorFileEntry[], EditorPaneError>;
  /** A file row was activated: the workbench opens or focuses its tab. */
  onRequestOpen(path: string): void;
  onError(error: unknown): void;
}

interface FileTree {
  readonly element: HTMLElement;
  /** Lists the tree again from disk, with every folder closed. */
  refresh(): Promise<void>;
  dispose(): void;
}

/** `runtime` is the renderer's one runtime: the tree enters Effect through
 *  it, and runs everything it starts in a scope of its own. */
export function createFileTree(
  runtime: ManagedRuntime.ManagedRuntime<never, never>,
  callbacks: FileTreeCallbacks,
): FileTree {
  const element = document.createElement('div');
  element.className = 'desktop-editor-tree';

  let disposed = false;
  /** `program`, with a defect sent to the log instead of ending its fiber
   *  unseen: nothing joins the tree's fibers. */
  const logDefect = (program: Effect.Effect<void>): Effect.Effect<void> =>
    Effect.catchDefect(program, (defect) =>
      Effect.sync(() => callbacks.onError(defect)),
    );
  // Everything the tree runs lives in its scope: disposing the tree
  // interrupts whatever is still in flight.
  const scope = Scope.makeUnsafe();
  const { tree, listing, directoryLoads, runInTree } = runtime.runSync(
    Effect.gen(function* () {
      const tree = yield* SubscriptionRef.make(FRESH_TREE);
      // The tree renders every value it takes, for its lifetime.
      yield* Effect.forkIn(
        logDefect(
          Stream.runForEach(SubscriptionRef.changes(tree), (state) =>
            Effect.sync(() => render(treeTemplate(state), element)),
          ),
        ),
        scope,
      );
      return {
        tree,
        /** The top-level listing: a newer refresh interrupts it. */
        listing: yield* FiberHandle.make<void>(),
        /** The folders being listed; a refresh interrupts them all. */
        directoryLoads: yield* FiberSet.make<void>(),
        /** Starts a fiber of the tree's scope. */
        runInTree: yield* FiberSet.makeRuntimePromise<never, void, never>(),
      };
    }).pipe(Scope.provide(scope)),
  );
  /** Run `program` in the tree's scope; the promise resolves when it ends,
   *  however it ends (each program reports its own failures). */
  const run = (program: Effect.Effect<void>): Promise<void> =>
    disposed
      ? Promise.resolve()
      : runInTree(logDefect(program)).catch(() => undefined);
  /** Change the tree's state from outside an Effect. */
  const setTree = (change: (state: TreeState) => TreeState): void =>
    runtime.runSync(SubscriptionRef.update(tree, change));

  /**
   * Opens the file a tree row addresses. Directories carry no editor content,
   * so they are filtered here rather than marked `disabled` — a disabled
   * `wa-tree-item` drops out of the roving tabindex entirely, which would make
   * a directory an unreachable hole in keyboard navigation.
   */
  function requestOpenFromRow(row: HTMLElement | null | undefined): void {
    if (row?.dataset.kind !== 'file') return;
    const path = row.dataset.path;
    if (path) callbacks.onRequestOpen(path);
  }

  function treeTemplate(state: TreeState): TemplateResult {
    const root = state.folders.get('');
    if (root?.state === 'failed')
      return renderNoticeCallout('Could not list project files.');
    if (root?.state !== 'loaded') {
      return renderLoadingState('Loading project files…');
    }
    if (root.entries.length === 0) {
      return renderEmptyState({
        icon: 'folder-open',
        title: 'No files found in this project.',
        // h2, not h3: the surrounding "Project" label (desktopShell.ts) is a
        // plain div, not a heading, so there's no h1/h2 in this sidebar
        // subtree to nest under.
        headingTag: 'h2',
        className: 'is-compact',
      });
    }
    return html`
      <div class="desktop-editor-tree-header">
        <span class="overline">Files</span>
        ${renderIconActionButton({
          id: 'editor-tree-refresh',
          icon: ACTION_ICON.refresh,
          label: 'Refresh file list',
          className: 'desktop-editor-tree-refresh',
          onClick: () => void refresh(),
        })}
      </div>
      <wa-tree
        class="desktop-editor-tree-list"
        selection="leaf"
        @wa-selection-change=${(
          event: CustomEvent<{ selection: HTMLElement[] }>,
        ) => requestOpenFromRow(event.detail.selection.at(-1))}
        @click=${handleTreeClick}
      >
        ${root.entries.map((node) => treeNodeTemplate(state, node))}
      </wa-tree>
    `;
  }

  /**
   * Re-open the already-selected row. `wa-tree.selectItem` only dispatches
   * `wa-selection-change` when the selected set actually changes, so clicking
   * the row that is already selected emits nothing — and the row stays
   * selected after its editor tab is closed, which would leave that file
   * unopenable from the tree.
   */
  function handleTreeClick(event: MouseEvent): void {
    if (!(event.target instanceof Element)) return;
    const row = event.target.closest<HTMLElement>('wa-tree-item');
    if (row?.hasAttribute('selected')) requestOpenFromRow(row);
  }

  function handleDirectoryToggle(
    event: Event,
    directory: string,
    expanded: boolean,
  ): void {
    // Tree item events bubble through ancestor tree items. Only the directory
    // whose disclosure control changed should update its expansion state.
    if (event.target !== event.currentTarget) return;
    setTree((state) => ({
      ...state,
      expanded: withMember(state.expanded, directory, expanded),
    }));
    if (expanded) {
      void run(
        FiberSet.run(directoryLoads, logDefect(loadDirectory(directory))).pipe(
          Effect.asVoid,
        ),
      );
    }
  }

  /** List one folder for the tree, the top level included. Each run asks
   *  anew, so an interrupted listing's late answer never satisfies the
   *  next. A refresh interrupts it, and clears what it would have written. */
  function loadDirectory(path: string): Effect.Effect<void> {
    return Effect.suspend(() => {
      const state = SubscriptionRef.getUnsafe(tree);
      const folder = state.folders.get(path);
      if (folder && folder.state !== 'failed') return Effect.void;
      const withListing = (listing: FolderListing) => (current: TreeState) => ({
        ...current,
        folders: new Map(current.folders).set(path, listing),
      });
      setTree(withListing({ state: 'listing' }));
      return callbacks.listFiles(path).pipe(
        Effect.match({
          onSuccess: (entries): FolderListing => ({
            state: 'loaded',
            entries: buildEditorDirectoryEntries(entries),
          }),
          onFailure: (error): FolderListing => {
            callbacks.onError(error);
            return { state: 'failed' };
          },
        }),
        Effect.flatMap((listing) =>
          SubscriptionRef.update(tree, withListing(listing)),
        ),
      );
    });
  }

  function treeNodeTemplate(
    state: TreeState,
    node: EditorDirectoryEntry,
  ): TemplateResult {
    if (node.kind === 'directory') {
      const expanded = state.expanded.has(node.path);
      const folder = state.folders.get(node.path);
      const loaded = folder?.state === 'loaded';
      const children = loaded ? folder.entries : [];
      const loading = folder?.state === 'listing';
      const failed = folder?.state === 'failed';
      return html`
        <wa-tree-item
          class="desktop-editor-tree-row"
          data-path=${node.path}
          data-kind="directory"
          .expanded=${expanded}
          .lazy=${!loaded}
          title=${node.path}
          @wa-lazy-load=${(event: Event) =>
            handleDirectoryToggle(event, node.path, true)}
          @wa-expand=${(event: Event) =>
            handleDirectoryToggle(event, node.path, true)}
          @wa-collapse=${(event: Event) =>
            handleDirectoryToggle(event, node.path, false)}
        >
          <span class="desktop-editor-tree-icon">
            ${waIcon(expanded ? 'folder-open' : 'folder')}
          </span>
          <span class="desktop-editor-tree-label truncate">${node.name}</span>
          ${
            loading
              ? html`<wa-tree-item class="desktop-editor-tree-status" disabled
                  >Loading…</wa-tree-item
                >`
              : nothing
          }
          ${
            failed
              ? html`<wa-tree-item
                  class="desktop-editor-tree-status tone-danger"
                  disabled
                  >Could not load folder</wa-tree-item
                >`
              : nothing
          }
          ${children.map((child) => treeNodeTemplate(state, child))}
        </wa-tree-item>
      `;
    }

    return html`
      <wa-tree-item
        class="desktop-editor-tree-row"
        data-path=${node.path}
        data-kind="file"
        title=${node.path}
      >
        <span class="desktop-editor-tree-icon"
          >${waIcon(WORKBENCH_KIND_META.editor.icon)}</span
        >
        <span class="desktop-editor-tree-label truncate">${node.name}</span>
      </wa-tree-item>
    `;
  }

  /** A refresh during another interrupts its listing and folder loads. */
  function refresh(): Promise<void> {
    return run(
      FiberSet.clear(directoryLoads).pipe(
        Effect.andThen(SubscriptionRef.set(tree, FRESH_TREE)),
        Effect.andThen(FiberHandle.run(listing, logDefect(loadDirectory('')))),
        Effect.flatMap(Fiber.await),
        Effect.asVoid,
      ),
    );
  }

  return {
    element,
    refresh,
    dispose() {
      disposed = true;
      runtime.runFork(Scope.close(scope, Exit.void));
    },
  };
}
