// The document resources of one project. Selection changes which owner is visible;
// only tab closure, project closure, or document disposal releases its resources.

import { Effect } from 'effect';
import { html, render } from 'lit';

import type { HostCommand } from '@texra/shared/session/hostRequest';
import type { HostOutcome } from '@texra/shared/session/sessionFrames';
import { postToMain } from './messageRoutes';
import type { Theme } from '@texra/shared/ipc';
import type { SessionSurfaces } from '@ui/progress/sessionSurfaces';
import { readState, type KeyValueStore } from '@ui/progress/PersistedState';
import { ProgressApp } from '@ui/progress/ProgressApp';
import { requestErrorText } from '@ui/copy/requestErrors';

import {
  DesktopShellStateSchema,
  openWorkbenchTab,
  workbenchTabId,
  type DesktopShellState,
  type WorkbenchTab,
} from '../shared/desktopShellState';
import {
  DESKTOP_LOCAL_COMMANDS,
  desktopCommandEntry,
  desktopCommandIcon,
} from '../shared/desktopCommandSurface';
import {
  DESKTOP_WORKSPACE_COMMANDS,
  type DesktopWorkspaceRequest,
} from '../shared/desktopWorkspaceMessages';
import { createPathToolbar } from './editorFileNotice';
import { createEditorPane, EditorPaneError } from './editorPane';
import { createFileTree } from './fileTree';
import { createPdfPane } from './pdfPane';
import { createReviewPane } from './reviewPane';
import { createTerminalPane } from './terminalPane';
import {
  createWorkbenchController,
  type PaneTable,
} from './workbenchController';

const FILE_REQUEST_TIMEOUT_MS = 60_000;

export function createProjectWorkbench(options: {
  session: string;
  surfaces: SessionSurfaces;
  storage: KeyValueStore;
  logsPane: HTMLElement;
  isActive(): boolean;
  confirmDiscard(title: string, discard: () => void): void;
  onLayoutChanged(session: string, previous: DesktopShellState): void;
}) {
  const { session, surfaces } = options;
  const surface = surfaces.get(session);
  if (!surface) throw new Error(`No surface for project ${session}.`);
  const layoutKey = `workbench:${session}`;
  let state = readState(options.storage, layoutKey, DesktopShellStateSchema);
  if (
    !state.dockLayout &&
    !state.workbenchTabs.some((tab) => tab.kind === 'agent')
  )
    state = openWorkbenchTab(state, { kind: 'agent' });

  let disposed = false;
  const getState = (): DesktopShellState => state;
  function updateState(next: DesktopShellState): void {
    if (disposed || state === next) return;
    const previous = state;
    state = next;
    options.storage.update(layoutKey, next);
    // Dockview already selected the panel it reports. Reconcile only a
    // change to the tabs or a selection the program is asking it to make.
    if (
      previous.workbenchTabs !== next.workbenchTabs ||
      (previous.activeTabId !== next.activeTabId &&
        next.activeTabId !== workbench.activeTabId())
    )
      workbench.syncState();
    options.onLayoutChanged(session, previous);
  }
  const send = (message: DesktopWorkspaceRequest) =>
    postToMain({ ...message, session });
  // The editor's file I/O is a host request answered to the pane, its
  // rejection worded as the progress view words one; closing the pane
  // interrupts whatever is still pending.
  const unexpected = (outcome: HostOutcome) =>
    Effect.fail(
      new EditorPaneError({
        message: `Unexpected response while reading file (${outcome.kind}).`,
      }),
    );
  // A read or a list on a hung mount would otherwise leave the pane's refresh
  // pending until the project closes. A write is never abandoned: the host
  // cannot cancel it, and a retry must not race a write still in flight.
  const workspaceFile = (
    action: Extract<HostCommand, { kind: 'workspaceFile' }>['action'],
  ) =>
    surface
      .hostRequest(
        { kind: 'workspaceFile', action },
        action.kind === 'write' ? undefined : FILE_REQUEST_TIMEOUT_MS,
      )
      .pipe(
        Effect.mapError(
          (error) =>
            new EditorPaneError({
              message: requestErrorText(error),
              cause: error,
            }),
        ),
      );
  const onError = (error: unknown): void => {
    // Closing a project rejects its pending I/O as part of disposal.
    if (!disposed) console.error('TeXRA editor pane', error);
  };
  let conversationView: ProgressApp | undefined;
  let fileTree: ReturnType<typeof createFileTree> | undefined;
  const editorCallbacks = {
    readFile: (path) =>
      Effect.flatMap(workspaceFile({ kind: 'read', path }), (outcome) =>
        outcome.kind === 'contents'
          ? Effect.succeed(outcome.contents)
          : unexpected(outcome),
      ),
    writeFile: (path, contents, base) =>
      Effect.flatMap(
        workspaceFile({ kind: 'write', path, contents, base }),
        (outcome) => {
          switch (outcome.kind) {
            case 'changedOnDisk':
              return Effect.succeed('changedOnDisk' as const);
            case 'done':
              return Effect.succeed('saved' as const);
            default:
              return unexpected(outcome);
          }
        },
      ),
    onDirtyChange: (path) =>
      workbench.redrawTab(workbenchTabId('editor', path)),
    onError,
  } satisfies Parameters<typeof createEditorPane>[2];
  /** Each editor tab's pane, by tab id. */
  const editors = new Map<string, ReturnType<typeof createEditorPane>>();
  let currentTheme: Theme | undefined;
  function openDocument(target: string): void {
    const id = workbenchTabId('editor', target);
    // An already active tab emits no activation event. Explicitly reopening it
    // still checks disk, while preserving unsaved edits through the pane's guard.
    if (workbench.activeTabId() === id) void editors.get(id)?.open();
    updateState(openWorkbenchTab(getState(), { kind: 'editor', target }));
  }
  const terminalPane = createTerminalPane({
    start: (sessionId, cols, rows) =>
      send({
        command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_START,
        sessionId,
        cols,
        rows,
      }),
    sendInput: (sessionId, data) =>
      send({
        command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_INPUT,
        sessionId,
        data,
      }),
    resize: (sessionId, cols, rows) =>
      send({
        command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_RESIZE,
        sessionId,
        cols,
        rows,
      }),
    close: (sessionId) =>
      send({ command: DESKTOP_WORKSPACE_COMMANDS.TERMINAL_CLOSE, sessionId }),
  });
  const reviewPane = createReviewPane(() => workbench.refresh('review'));
  const renderReview = (_tab: WorkbenchTab, host: HTMLElement): void => {
    render(
      html`<section class="desktop-review-pane">
        ${reviewPane.content(currentTheme)}
      </section>`,
      host,
    );
  };
  const pdfPane = createPdfPane({
    // The desktop answers `openFile` by handing the path to the OS, and
    // shows a failure in the window's own notice before it answers.
    openExternally: (path) =>
      void Effect.runFork(
        Effect.exit(surface.hostRequest({ kind: 'openFile', path })),
      ),
  });
  const panes = {
    agent: {
      zone: 'edge',
      size: { width: 380 },
      mount: (_tab, host) => {
        host.classList.add('shell-conversation');
        conversationView = new ProgressApp();
        conversationView.setAttribute('placement', 'embedded');
        conversationView.setAttribute('data-desktop-view', 'progress');
        conversationView.showSession(surface);
        host.append(conversationView);
      },
      release() {
        conversationView = undefined;
      },
    },
    files: {
      zone: 'navigator',
      size: { width: 220 },
      mount: (_tab, host) => {
        host.classList.add('shell-files');
        fileTree = createFileTree(surfaces.runtime, {
          listFiles: (directory) =>
            Effect.flatMap(
              workspaceFile({ kind: 'list', directory }),
              (outcome) =>
                outcome.kind === 'entries'
                  ? Effect.succeed(outcome.entries)
                  : unexpected(outcome),
            ),
          onRequestOpen: openDocument,
          onError,
        });
        host.append(fileTree.element);
        void fileTree.refresh();
      },
      update: () => void fileTree?.refresh(),
      release() {
        fileTree?.dispose();
        fileTree = undefined;
      },
    },
    editor: {
      zone: 'document',
      mount: (tab, host) => {
        const editor = createEditorPane(
          surfaces.runtime,
          tab.target,
          editorCallbacks,
        );
        if (currentTheme) editor.setTheme(currentTheme);
        editors.set(tab.id, editor);
        host.append(
          editor.element,
          createPathToolbar(tab.target, {
            text: desktopCommandEntry(DESKTOP_LOCAL_COMMANDS.SAVE_FILE).title,
            icon: desktopCommandIcon(DESKTOP_LOCAL_COMMANDS.SAVE_FILE),
            onClick: () => void editor.save(),
          }),
        );
        void editor.open();
      },
      layout: (tab) => editors.get(tab.id)?.layout(),
      update: (tab) => void editors.get(tab.id)?.refresh(),
      activate: (tab) => {
        void editors.get(tab.id)?.open();
      },
      release: (tab) => {
        editors.get(tab.id)?.dispose();
        editors.delete(tab.id);
      },
      isDirty: (tab) => editors.get(tab.id)?.hasUnsavedChanges() ?? false,
    },
    terminal: {
      zone: 'bottom',
      size: { height: 220 },
      mount: (tab, host) => host.append(terminalPane.elementFor(tab.id)),
      layout: (tab) => terminalPane.activate(tab.id, false),
      release: (tab) => terminalPane.dispose(tab.id),
    },
    review: {
      zone: 'document',
      mount: renderReview,
      update: renderReview,
    },
    pdf: {
      zone: 'document',
      mount: (tab, host) => host.append(pdfPane.elementFor(tab)),
      update: (tab) => void pdfPane.elementFor(tab),
      release: (tab) => pdfPane.dispose(tab.id),
    },
    // One logs element serves every project: the visible project holds it.
    logs: {
      zone: 'bottom',
      size: { height: 220 },
      mount: (_tab, host) => {
        if (options.isActive()) host.append(options.logsPane);
      },
      layout: (_tab, host) => {
        // Moving the shared viewer also moves focus out of its controls.
        if (options.logsPane.parentElement !== host)
          host.append(options.logsPane);
      },
    },
  } satisfies PaneTable;
  const workbench = createWorkbenchController({
    session,
    isActive: options.isActive,
    confirmDiscard: options.confirmDiscard,
    panes,
    terminalPane,
    getState,
    updateShell: updateState,
  });

  return {
    session,
    getState,
    updateState,
    get conversationView() {
      return conversationView;
    },
    saveActiveEditor() {
      const id = workbench.activeTabId();
      if (id) void editors.get(id)?.save();
    },
    hasUnsavedChanges() {
      return [...editors.values()].some((editor) => editor.hasUnsavedChanges());
    },
    terminalPane,
    reviewPane,
    pdfPane,
    workbench,
    setTheme(theme: Theme) {
      currentTheme = theme;
      for (const editor of editors.values()) editor.setTheme(theme);
      workbench.refresh('review');
      terminalPane.refreshTheme();
    },
    dispose() {
      disposed = true;
      workbench.dispose();
    },
  };
}
