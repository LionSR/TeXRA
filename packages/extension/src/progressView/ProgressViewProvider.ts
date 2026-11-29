/** The sidebar and editor tab render one session; this provider owns their
 * ports, host snapshot, request handling, and onboarding presentation. */
import * as path from 'node:path';

import * as vscode from 'vscode';
import {
  Deferred,
  Effect,
  Exit,
  FileSystem,
  Option,
  Scope,
  Stream,
} from 'effect';

import { scopedFork, withProcessServices } from '@texra-ai/worldline/host';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import {
  attentionOf,
  formatResultCount,
  type AgentConfig,
  type FileLocation,
  type RunId,
} from '@texra-ai/worldline/schemas';
import { VscodeToolEditApprovalHost } from '@frontend/approval/VscodeToolEditApprovalHost';
import { openBuilt, type ShowBuilt } from '@frontend/latex/openBuild';
import { getLinterMessages } from '@frontend/latex/linter';
import { executeVscodeCommand } from '@frontend/system/commandUtils';
import { vscodeUi } from '@frontend/hosts/VscodeUiHost';
import { eventStream, tokenCancelled } from '@frontend/vscode/vscodeEvents';
import { sectionCountLabel } from '@ui/copy/runStatus';
import {
  fromHost,
  fromHostSync,
  hostFailed,
} from '@texra/controllers/session/hostCallFailure';
import type { HostFailed } from '@texra/hosts/uiHosts';
import { getFilterExtensions } from '@texra/common/files/fileTypeUtils';
import { DocumentFileTypeSchema } from '@texra/shared/launcher/fileTypes';
import { commandCatalogById } from '@texra/shared/commands/catalog';
import {
  PdfOpenFailed,
  type EditorCapabilities,
  type ManualCriticismEntry,
} from '@texra/tools/editorHost';
import { projectDisplayOf } from '@texra/shared/session/hostSnapshot';
import type { SessionWire } from '@texra/shared/session/sessionFrames';
import { HostDraftRequests } from '@texra/controllers/session/hostDraftRequests';
import type { HostSnapshotSource } from '@texra/controllers/session/hostSnapshotSource';
import {
  openGuiWindow,
  type GuiSession,
} from '@texra/controllers/session/openGuiWindow';
import type {
  AttachedPort,
  SessionBridge,
} from '@texra/controllers/session/SessionBridge';
import { BundledViewContentProvider } from '../common/webview/BundledViewContentProvider';

import {
  createExtensionHostRequests,
  type ExtensionHostRequestsOptions,
} from './extensionHostRequests';
import type { Session, WorkspaceRoots } from '@texra-ai/worldline';
import type {
  ProcessRuntime,
  ProcessServices,
  ScopedFork,
} from '@texra-ai/worldline/host';

const CHANNEL = 'ProgressViewProvider';

/** The toast that names a run when its progress view cannot be revealed:
 *  the run's agent, model and files. */
function launchNotice(config: AgentConfig): string {
  const primaryInput = config.inputFiles[0];
  const inputName = primaryInput
    ? path.basename(primaryInput)
    : 'selected input';
  return `"${config.label}" is processing ${inputName} with ${config.model}.`;
}

/** Focus the sidebar view. */
const showInSidebar: Effect.Effect<void, HostFailed> = executeVscodeCommand(
  'texra.mainView.focus',
).pipe(
  Effect.asVoid,
  Effect.mapError((cause) => hostFailed('showInSidebar', cause)),
);

/** One surface: a VS Code webview attached to the bridge as a port. */
interface Surface<View extends vscode.WebviewView | vscode.WebviewPanel> {
  readonly view: View;
  attached?: AttachedPort;
  /** The port's lifetime: its listeners, its page render and its entry in
   *  the provider's surfaces end when this closes. */
  readonly scope: Scope.Closeable;
}

/** The two surfaces by placement, each present while attached. */
interface Surfaces {
  sidebar?: Surface<vscode.WebviewView>;
  editor?: Surface<vscode.WebviewPanel>;
}

/** The window a view is opened on, as `openGuiWindow` answers it. */
type GuiWindow = Effect.Success<ReturnType<typeof openGuiWindow>>;

/** What the view is built over: its window's parts and the scope it lives
 *  in. */
interface ViewParts {
  readonly window: GuiWindow;
  /** Where this window's runs run: the service's session, or this one. */
  readonly runSession: Session;
  /** The view's scope: each surface's scope is a child of it, so the
   *  surfaces close first when it does. */
  readonly scope: Scope.Scope;
  readonly contentProvider: BundledViewContentProvider;
  readonly runtime: ProcessRuntime;
  /** The view's run function: a surface's posts and messages start their
   *  work there, so a request a surface sent outlives that surface and
   *  ends with the view. */
  readonly fork: ScopedFork<ProcessServices>;
}

export class ProgressViewProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'texra.mainView';

  /**
   * Build the view in a child of the caller's scope, which owns all of it:
   * the recorder, the window (bridge, snapshot, tool-edit previews), the
   * followers and the workspace watchers. It closes where the caller's
   * scope reaches the point this was built at: the surfaces first, then
   * everything built here, last-in first-out.
   */
  static readonly make = Effect.fn('ProgressViewProvider.make')(
    function* (
      context: vscode.ExtensionContext,
      /** Process runtime shared with every extension surface. */
      runtime: ProcessRuntime,
      /** The window's roots: its workspace, storage and settings stores. */
      roots: WorkspaceRoots,
      /** Where this window's runs run: the service's session, or this
       *  process's own with the handle that owns it. */
      windowSession: GuiSession,
      /** Add an agent's entry to the editor's criticism diagnostics;
       *  false while they are off. */
      addCriticism: (entry: ManualCriticismEntry) => boolean,
      /** The settings view's verbs this view's cards and links run. The
       *  settings view is built after this one, so each waits for it. */
      settings: Pick<
        ExtensionHostRequestsOptions,
        'openSettings' | 'signInSubscription'
      >,
    ) {
      const scope = yield* Scope.Scope;
      const fork = yield* scopedFork<ProcessServices>();
      const draftRequests = yield* HostDraftRequests.make;
      const contentProvider = new BundledViewContentProvider(
        context,
        'TeXRA Tasks',
        'progressView',
      );
      const runSession = windowSession.session;
      const storageRoot = context.storageUri ?? context.globalStorageUri;
      // The host's verbs that place or reveal a surface act on the view, which
      // is built over the window they are part of: they wait for it.
      const built = yield* Deferred.make<ProgressViewProvider>();
      const onView = <A, E, R>(
        act: (view: ProgressViewProvider) => Effect.Effect<A, E, R>,
      ) => Effect.flatMap(Deferred.await(built), act);
      // What this window does for a run, whether it runs here or in the
      // service: notices, and the editor's diagnostics, inline criticism and
      // PDF viewer, which the editor tools read through the registry.
      const editor: EditorCapabilities = {
        readDiagnostics: getLinterMessages,
        addCriticism: (payload) => Effect.sync(() => addCriticism(payload)),
        openPdf: ({
          location,
          preserveFocus,
        }: {
          readonly location: FileLocation;
          readonly preserveFocus: boolean;
        }) =>
          executeVscodeCommand(
            'vscode.open',
            vscode.Uri.file(location.absolutePath),
            {
              viewColumn: vscode.ViewColumn.Beside,
              preserveFocus,
            } satisfies vscode.TextDocumentShowOptions,
          ).pipe(
            Effect.mapError(
              (cause) =>
                new PdfOpenFailed({
                  path: location.absolutePath,
                  message: 'Could not open the PDF in VS Code.',
                  cause,
                }),
            ),
          ),
      };
      // "Show a built file" for every caller in this window: a scheduled PDF
      // viewer opens in the view's scope, so a close of the view cancels an
      // open still waiting.
      const showBuilt: ShowBuilt = (location, preserveFocus) =>
        openBuilt(roots, location, preserveFocus).pipe(
          Effect.provideService(Scope.Scope, scope),
        );
      const focusChanged = eventStream(
        vscode.window.onDidChangeWindowState,
      ).pipe(
        Stream.filter((state) => state.focused),
        Stream.as(undefined),
      );
      const gui = yield* openGuiWindow({
        runs: windowSession,
        roots,
        project: projectDisplayOf(roots.storage, roots.workspace),
        snapshot: {
          workspaceRoots: () =>
            vscode.workspace.workspaceFolders?.map((folder) => ({
              label: folder.name,
              value: folder.uri.fsPath,
            })) ?? [],
        },
        // The tool-edit preview: staged copies of the original and proposed
        // content the diff editor shows, for each tool edit the session
        // where the runs run lists, until the view drops it or the window
        // goes.
        toolEdits: new VscodeToolEditApprovalHost(
          path.join(storageRoot.fsPath, 'tool-edit-previews'),
          showBuilt,
        ),
        focus: {
          now: () => vscode.window.state.focused,
          gained: Stream.suspend(() =>
            vscode.window.state.focused
              ? Stream.concat(Stream.succeed(undefined), focusChanged)
              : focusChanged,
          ),
        },
        draftRequests,
        host: {
          ...createExtensionHostRequests({
            roots,
            extensionPath: context.extensionPath,
            extensionId: context.extension.id,
            ...settings,
            popOutToEditor: () => onView((view) => view.popOutToEditor()),
            showInSidebar: () => showInSidebar,
          }),
          // The open-and-build program takes this window's file services
          // from the runtime's context, which the session that forks it
          // does not carry.
          openFile: (payload) =>
            withProcessServices(
              runtime,
              showBuilt(payload.location, payload.preserveFocus),
            ),
          window: editor,
          runs: {
            showRunView: () => onView((view) => view.showProgressView()),
            // Or name the run in a toast when the list cannot be shown.
            revealProgress: (config: AgentConfig) =>
              onView((view) => view.revealProgress(config)),
          },
        },
      });
      const view = new ProgressViewProvider({
        window: gui,
        runSession,
        scope,
        contentProvider,
        runtime,
        fork,
      });
      yield* Deferred.succeed(built, view);
      yield* Effect.forkScoped(view.followAttention());
      yield* view.followWorkspace();
      yield* gui.snapshot.refresh;
      yield* Effect.logDebug('ProgressViewProvider initialized').pipe(
        withLogChannel(CHANNEL),
      );
      return view;
    },
    (build) =>
      Effect.flatMap(Scope.Scope, (owner) =>
        Effect.flatMap(Scope.fork(owner), (scope) =>
          Scope.provide(build, scope),
        ),
      ),
  );

  private readonly bridge: SessionBridge;
  private readonly snapshot: HostSnapshotSource;
  private readonly scope: Scope.Scope;
  private readonly contentProvider: BundledViewContentProvider;

  /** The sidebar while VS Code holds one resolved, and the popped-out tab;
   *  an entry leaves when its surface's scope closes. */
  private readonly surfaces: Surfaces = {};
  /** The window this view shows: its launcher and setup verb for the
   *  commands, the settings view's verbs on its runs, and the snapshot the
   *  setup pill follows. */
  public readonly window: GuiWindow;
  /** Where this window's runs run: the service's session, or this one. */
  private readonly runSession: Session;

  /** The sidebar's badge: the requests this window can answer. */
  private badge: vscode.ViewBadge | undefined;

  private readonly runtime: ProcessRuntime;
  private readonly fork: ScopedFork<ProcessServices>;
  private constructor(parts: ViewParts) {
    this.window = parts.window;
    this.bridge = parts.window.bridge;
    this.snapshot = parts.window.snapshot;
    this.scope = parts.scope;
    this.contentProvider = parts.contentProvider;
    this.runSession = parts.runSession;
    this.runtime = parts.runtime;
    this.fork = parts.fork;
  }

  // --- The host snapshot's producers ---

  /** Follow the workspace for the view's lifetime: its files and its
   *  folders. */
  private readonly followWorkspace = Effect.fn(
    'ProgressViewProvider.followWorkspace',
  )({ self: this }, function* () {
    // Watch exactly the file types the launcher file lists are built from
    // (fileListingRules), so the watched set cannot drift from what the
    // lists display.
    const extensions = new Set(
      DocumentFileTypeSchema.literals.flatMap(getFilterExtensions),
    );
    const filePattern =
      extensions.size === 0 ? '**/*' : `**/*.{${[...extensions].join(',')}}`;
    // One listing per burst of creates and deletes: a checkout that adds
    // a thousand files lists the workspace once, not a thousand times.
    const filesChanged = Stream.unwrap(
      Effect.acquireRelease(
        Effect.sync(() =>
          vscode.workspace.createFileSystemWatcher(filePattern),
        ),
        (fileWatcher) => Effect.sync(() => fileWatcher.dispose()),
      ).pipe(
        Effect.map((fileWatcher) =>
          Stream.merge(
            eventStream(fileWatcher.onDidCreate),
            eventStream(fileWatcher.onDidDelete),
          ),
        ),
      ),
    );
    // Only a non-first workspace folder can be added or removed here: VS
    // Code restarts the extension host for a first-folder change, so the
    // storage root never moves under a live window (#11432).
    const foldersChanged = eventStream(
      vscode.workspace.onDidChangeWorkspaceFolders,
    );
    yield* Effect.forkScoped(
      Stream.runForEach(foldersChanged, () =>
        this.snapshot.refreshWorkspaceRoots.pipe(
          Effect.andThen(this.snapshot.refreshFiles),
        ),
      ),
    );
    yield* Effect.forkScoped(
      filesChanged.pipe(
        Stream.debounce('300 millis'),
        Stream.runForEach(() => this.snapshot.refreshFiles),
      ),
    );
  });

  // --- Ports ---

  /** The sidebar slot: VS Code resolves it once per document. */
  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    token: vscode.CancellationToken,
  ): Promise<void> {
    if (token.isCancellationRequested) return Promise.resolve();
    webviewView.webview.options = {
      enableScripts: true,
      enableCommandUris: true,
      localResourceRoots: this.contentProvider.localResourceRoots,
    };
    webviewView.badge = this.badge;
    return this.runtime.runPromise(this.attach('sidebar', webviewView, token));
  }

  /** Attach `view` as the `id` surface, replacing one attached there; when
   *  VS Code disposes the view, its scope closes. */
  private readonly attach = (
    id: keyof Surfaces,
    view: vscode.WebviewView | vscode.WebviewPanel,
    token?: vscode.CancellationToken,
  ) =>
    Effect.acquireUseRelease(
      Scope.fork(this.scope),
      (scope) => {
        const bind = this.bindSurface(id, view, scope).pipe(
          Effect.catch((error) =>
            scope.state._tag === 'Closed' ? Effect.void : Effect.fail(error),
          ),
        );
        return token
          ? Effect.raceFirst(
              bind,
              tokenCancelled(token).pipe(
                Effect.andThen(Scope.close(scope, Exit.void)),
              ),
            )
          : bind;
      },
      (scope, exit) =>
        Exit.isFailure(exit) ? Scope.close(scope, exit) : Effect.void,
    );

  private readonly bindSurface = Effect.fn('ProgressViewProvider.attach')(
    { self: this },
    function* (
      id: keyof Surfaces,
      view: vscode.WebviewView | vscode.WebviewPanel,
      scope: Scope.Closeable,
    ): Effect.fn.Return<
      void,
      HostFailed,
      FileSystem.FileSystem | ProcessServices
    > {
      const surface: Surface<typeof view> = { view, scope };
      const closed = () => scope.state._tag === 'Closed';
      // VS Code owns the sidebar, but the extension owns its editor panel.
      if ('dispose' in view)
        yield* Scope.addFinalizer(
          scope,
          Effect.sync(() => view.dispose()),
        );
      // A view can disappear while its previous port releases a recording.
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          view.onDidDispose(() =>
            this.runtime.runFork(Scope.close(scope, Exit.void)),
          ),
        ),
        (listener) =>
          Effect.sync(() => {
            listener.dispose();
            if (this.surfaces[id] === surface) delete this.surfaces[id];
          }),
      ).pipe(Scope.provide(scope));
      if (closed()) return;
      this.closeSurface(this.surfaces[id]);
      // cast: each caller passes the view its placement holds. Claim the
      // slot before awaiting the port so a newer view also closes a pending one.
      Object.assign(this.surfaces, { [id]: surface } as Surfaces);
      // The post starts synchronously inside the fork, so sends keep their
      // order.
      const send = (message: SessionWire): void => {
        this.fork(
          fromHost('webview.postMessage', () =>
            view.webview.postMessage(message),
          ).pipe(
            Effect.flatMap((delivered) =>
              delivered
                ? Effect.void
                : Effect.logWarning(
                    `A ${message.message._tag} message was not delivered to ${id}`,
                  ),
            ),
            Effect.catch((error) =>
              Effect.logWarning(
                `Posting a ${message.message._tag} message to ${id} failed: ${error.message}`,
              ),
            ),
            withLogChannel(CHANNEL),
          ),
        );
      };
      const attached = yield* this.bridge
        .attach({ id, send, owner: scope })
        .pipe(Effect.mapError((cause) => hostFailed('attach', cause)));
      if (closed()) return;
      surface.attached = attached;
      yield* Effect.acquireRelease(
        Effect.sync(() =>
          view.webview.onDidReceiveMessage((message) => {
            this.fork(attached.receive(message));
          }),
        ),
        (listener) => Effect.sync(() => listener.dispose()),
      ).pipe(Scope.provide(scope));
      // The template is read off this tick (it never fails: a failed render
      // is a reported error page); a port closed before it lands paints
      // nothing, because closing the port interrupts the render.
      yield* Effect.forkIn(
        this.contentProvider.render(
          view.webview,
          (html) => {
            view.webview.html = html;
          },
          { sessionKey: this.bridge.key, placement: id },
        ),
        surface.scope,
      );
    },
    withLogChannel(CHANNEL),
  );

  private closeSurface(
    surface: Surface<vscode.WebviewView | vscode.WebviewPanel> | undefined,
  ): void {
    if (surface) this.runtime.runFork(Scope.close(surface.scope, Exit.void));
  }

  /**
   * The one rule for which surface a host action lands on: the one the user
   * is looking at, the editor tab first while it is the active panel, then a
   * visible sidebar, then a visible tab. Attachment is not visibility here:
   * the sidebar keeps its port and its own webview state while hidden
   * (`retainContextWhenHidden`), so a hidden sidebar must not outrank the
   * tab on screen. `undefined` when no surface is showing.
   */
  private visibleSurface(): AttachedPort | undefined {
    const { sidebar, editor } = this.surfaces;
    if (editor?.view.active === true) return editor.attached;
    if (sidebar?.view.visible === true) return sidebar.attached;
    if (editor?.view.visible === true) return editor.attached;
    return undefined;
  }

  /** `texra.execute` with no configuration (Cmd+Alt+E): the composer's
   *  Send in the view the user is in, which is the visible surface and its
   *  own draft. With none showing, the sidebar, shown first so the action
   *  has a surface to land on. */
  public readonly submit = Effect.fn('ProgressViewProvider.submit')(
    { self: this },
    function* () {
      const port = this.visibleSurface();
      if (port !== undefined && port === this.surfaces.editor?.attached) {
        port.surfaceAction({ kind: 'submit' });
        return;
      }
      yield* showInSidebar;
      this.surfaces.sidebar?.attached?.surfaceAction({ kind: 'submit' });
    },
  );

  /**
   * Bring a surface forward: the tab while it is attached, else the
   * sidebar. A reveal the user asked for takes focus; one the window
   * makes on its own (`preserveFocus`) leaves it where the user is typing,
   * so a focused card's single-key answers do not catch keystrokes meant
   * for the editor.
   */
  private reveal(preserveFocus: boolean): Effect.Effect<void, HostFailed> {
    const { editor, sidebar } = this.surfaces;
    if (editor)
      return fromHostSync('reveal', () =>
        editor.view.reveal(undefined, preserveFocus),
      );
    // A quiet reveal shows a resolved sidebar in place; one that takes focus
    // runs the focus command, which also opens a collapsed container.
    if (sidebar && preserveFocus)
      return fromHostSync('reveal', () => sidebar.view.show(true));
    return showInSidebar;
  }

  /** Follow the session for the view's lifetime: the sidebar's badge counts
   *  the requests this window can answer, and a new one brings its run on
   *  screen without taking focus. The card stays the one place to
   *  answer; nothing here decides a request. */
  private followAttention(): Effect.Effect<void> {
    // Unseeded: the first view is what was already pending when the window
    // subscribed, which the badge shows and nothing reveals.
    return Stream.runForEach(
      Stream.zipWithPrevious(this.runSession.view.changes),
      ([previous, view]) => {
        const { requests, arrived } = attentionOf(
          view,
          Option.getOrUndefined(previous),
        );
        this.setBadge(requests.length);
        const [first] = arrived;
        return first ? this.bringForward(first.runId) : Effect.void;
      },
    );
  }

  private setBadge(count: number): void {
    if (count === (this.badge?.value ?? 0)) return;
    this.badge =
      count === 0
        ? undefined
        : {
            value: count,
            tooltip: sectionCountLabel(
              'waiting',
              formatResultCount(count, 'request'),
            ),
          };
    const sidebar = this.surfaces.sidebar?.view;
    if (sidebar) sidebar.badge = this.badge;
  }

  /** Bring a waiting request's run on screen without taking focus. A
   *  failure is warn-logged, so the attention follower survives to keep the
   *  badge current. */
  private bringForward(runId: RunId): Effect.Effect<void> {
    return Effect.gen({ self: this }, function* () {
      if (this.visibleSurface() === undefined) yield* this.reveal(true);
      // A surface on the New-task state opens this run, visible or just
      // revealed; one showing a session keeps it, and its run tabs mark the
      // one waiting.
      this.bridge.surfaceAction({ kind: 'showSessions', runId });
    }).pipe(
      Effect.catch((failure) =>
        Effect.logWarning(
          `A waiting request could not be revealed: ${failure.message}`,
        ).pipe(withLogChannel(CHANNEL)),
      ),
    );
  }

  /**
   * Bring the progress view into view for a run this window just started
   * (the run actions' `revealProgress`), or name the run in a toast when it
   * cannot be made visible.
   */
  public readonly revealProgress = Effect.fn(
    'ProgressViewProvider.revealProgress',
  )({ self: this }, function* (config: AgentConfig) {
    if (this.visibleSurface() !== undefined) return;
    // A failed reveal is a diagnostic, not non-delivery: fall through to the
    // visibility re-check and the toast (#10554).
    yield* this.showProgressView().pipe(
      Effect.ignore({
        log: 'Warn',
        message: 'Failed to reveal the progress view',
      }),
    );
    // Delivery is the reveal actually becoming visible, not the reveal
    // command resolving.
    if (this.visibleSurface() !== undefined) return;
    // The toast is the delivered surface when the view cannot be made
    // visible, even if the user dismisses it without retrying the reveal.
    const selection = yield* vscodeUi.ask('info', launchNotice(config), {
      items: [commandCatalogById['texra.showProgressView'].title],
    });
    if (!selection) return;
    yield* this.showProgressView().pipe(
      Effect.ignore({
        log: 'Warn',
        message: 'Failed to retry the progress-view reveal',
      }),
    );
  });

  /** The New-task state in the sidebar (`texra.showMainView`). */
  public readonly showLauncher = Effect.fn('ProgressViewProvider.showLauncher')(
    { self: this },
    function* () {
      yield* showInSidebar;
      this.bridge.surfaceAction({ kind: 'selectNew' });
    },
  );

  public readonly showProgressView = Effect.fn(
    'ProgressViewProvider.showProgressView',
  )({ self: this }, function* () {
    const hadTab = this.surfaces.editor !== undefined;
    yield* this.reveal(false);
    if (hadTab) return;
    // Each surface decides from its own selection: one on the New-task
    // state opens the newest session, one showing a session keeps it.
    const newest = this.runSession.view.current().order.at(0);
    if (newest !== undefined)
      this.bridge.surfaceAction({ kind: 'showSessions', runId: newest });
  });

  public readonly popOutToEditor = Effect.fn(
    'ProgressViewProvider.popOutToEditor',
  )({ self: this }, function* () {
    if (this.surfaces.editor) {
      this.surfaces.editor.view.reveal(vscode.ViewColumn.One);
      return;
    }
    const panel = vscode.window.createWebviewPanel(
      'texra.progress.panel',
      'TeXRA Tasks',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        enableCommandUris: true,
        retainContextWhenHidden: true,
        localResourceRoots: this.contentProvider.localResourceRoots,
      },
    );
    panel.iconPath = new vscode.ThemeIcon('pulse');
    yield* this.attach('editor', panel);
  });
}
