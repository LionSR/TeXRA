/**
 * A GUI window of one session, as both GUI hosts build it: the session
 * bridge its surfaces subscribe to, its host snapshot, its tool-edit view,
 * its attachment as the project's window, its run actions, its file actions,
 * its transcript export, and the `host.request` body both hosts answer
 * through: one switch, one case order, one wire contract, over a table each
 * host fills with the verbs it actually performs ({@link GuiWindowHost}). The
 * policy (the order, the guards, the refusal wording, the guide pages) lives
 * here once, and the difference between the hosts is the table. A verb only
 * some hosts have (the editor's files, the tab pop-out, the getting-started
 * commands) is an optional member, and the body refuses a request for one a
 * host leaves out.
 */
import * as path from 'node:path';

import { Effect, Exit, FileSystem, Layer, Scope, Stream } from 'effect';

import type {
  Session,
  WorkspaceRoots,
  HostPresentation,
  RuntimePresentationEventPayloads,
} from '@texra-ai/worldline';
import {
  PlanQuotas,
  presenterOn,
  sessionFsLayer,
  workspaceEnvironmentLayer,
  type PresentationEventHandlers,
  type ProcessServices,
  setReasoningLevel,
} from '@texra-ai/worldline/host';
import { workspaceRelativePath } from '@texra-ai/worldline/node';
import {
  AppSignals,
  Secrets,
  ToolRegistry,
  type StorageFs,
  WorkspaceFs,
  runDirUnder,
} from '@texra-ai/worldline/plugins';
import { getIncludedExtensions } from '@texra/common/files/fileTypeUtils';
import type {
  GettingStartedAction,
  HostCommand,
} from '@texra/shared/session/hostRequest';
import {
  projectDisplayOf,
  type HostSnapshot,
} from '@texra/shared/session/hostSnapshot';
import type { SettingsTarget } from '@texra/shared/settingsView/settingsTarget';
import type { HostOutcome } from '@texra/shared/session/sessionFrames';
import type { Dialogs, ExternalOpener } from '@texra/hosts/uiHosts';
import type { TexraPlugin } from '@texra/tools/registry';
import {
  ToolEditApprovalController,
  type ToolEditApprovalHost,
} from '@texra/controllers/approval/ToolEditApprovalController';
import {
  attachDroppedFiles,
  fieldTakes,
} from '@texra/controllers/mainView/MainViewDroppedFilesController';
import {
  launchFormOf,
  prepareSurfaceLaunch,
} from '@texra/controllers/mainView/backend/MainViewRunLaunchController';
import {
  exportRunTranscript,
  type TranscriptExportHost,
} from '@texra/controllers/progressView/exportTranscript';
import {
  ApiKeyPromptFailed,
  ProgressApiKeyRetryController,
} from '@texra/controllers/progressView/ProgressApiKeyRetryController';
import { linkOutage, type ServiceLink } from '@texra/controllers/server/client';
import {
  attachWindowHost,
  type WindowClient,
  type WindowHost,
} from '@texra/controllers/server/windowHost';
import { texraGuideUrl } from '@ui/copy/guide';
import { HISTORY_SOURCES } from '@ui/copy/onboarding';
import { pickLauncherFiles, type OpenFilesDialog } from './launcherFilePicker';
import { createHostRunActions, type HostRunActions } from './hostRunActions';
import { openHostSnapshotSource } from './hostSnapshotSource';
import { SessionBridge } from './SessionBridge';
import { findLabelInWorkspace } from './workspaceFileOptions';
import { windowNotices, type AskNotice } from './windowNotices';
import { answerWorkspaceFile } from './workspaceFileRequest';
import type { WriteProjectFile } from '@texra/common/files/projectFileWrite';
import type { AgentConfig, RunId } from '@texra-ai/worldline/schemas';
import {
  toErrorMessage,
  formatResultCount,
  Cancelled,
  Rejected,
  Unavailable,
} from '@texra-ai/worldline/schemas';
import type { ApiKeyProviderId } from '@texra-ai/llm';
import type { HostDraftRequests } from './hostDraftRequests';
import {
  setFirstRunDone,
  setOnboardingDeclined,
} from '@texra/controllers/onboarding/onboardingFunnel';
import { openWindowSetup } from '@texra/controllers/onboarding/setupLaunch';
import {
  hostFailure,
  openLink,
  type HostCommandFailure,
} from '@texra/controllers/session/hostCallFailure';

/** A window's runs: its project's session, wherever its runs run (here,
 *  or in the background service), and the link the window attaches
 *  through (this process's windows, or the service's). */
export interface GuiSession {
  readonly session: Session;
  readonly link: ServiceLink<WindowClient>;
  /** Where the runs run, decided once at open: in the service, or in this
   *  process with why when the window has a folder the service would hold
   *  (it was out of reach); null for a window with no folder, which the
   *  service never holds. */
  readonly where: 'service' | { readonly local: string | null };
  /** The write of a project file on a person's word (the editor's save, an
   *  accept), run where the runs run: one process reads, decides and writes
   *  a file, under one write lane. */
  readonly writeFile: WriteProjectFile;
}

/** A host's optional verb, or the refusal naming what it would have done. */
const bound = <A>(verb: A | undefined, label: string) =>
  verb === undefined
    ? Effect.fail(
        new Rejected({ reason: `${label} is not available in this app.` }),
      )
    : Effect.succeed(verb);

/** A verb a host binds: it runs on the fiber the window's dispatch owns, and
 *  its failure is the value the case answers with. */
type HostVerb<A> = Effect.Effect<
  A,
  HostCommandFailure,
  ProcessServices | StorageFs | WorkspaceFs
>;

/**
 * What a host does for its window: the verbs behind the `host.request` body,
 * and what its notices, run view, file actions and transcript export do.
 * Every member is a capability the host performs; nothing here decides
 * anything, which is the point: the decision -- the order, the guard, the
 * refusal wording -- is in the one body below.
 */
export interface GuiWindowHost {
  /** The window's notices. */
  readonly notify: Dialogs['notify'];
  /** A notice with one button per label, behind the failure and
   *  instruction notices the body words and wires. */
  readonly ask: AskNotice;
  /** Open a file by its absolute path, at a line when one is named. */
  openPath(absolutePath: string, line: number | undefined): HostVerb<void>;
  /** The host's native dialog that opens several files, behind the
   *  launcher's file picker. */
  readonly openFiles: OpenFilesDialog;
  /** Settings at a target, or where it was last left without one. */
  openSettings(target: SettingsTarget | undefined): HostVerb<void>;
  /** Ask for a provider API key, `provider`'s when a retry names one: a
   *  prompt on one host, the Models tab on the other. The caller re-reads
   *  the secret store after this returns. It reads only the key store, so
   *  a notice's button, which runs outside a request, can run it too. */
  setApiKey(
    provider?: ApiKeyProviderId,
  ): Effect.Effect<void, HostCommandFailure, Secrets>;
  /** Open a web address in the browser. A failed open is answered, in the
   *  body below, as a rejection naming the address. */
  readonly openExternal: ExternalOpener['openExternal'];
  /** The welcome page's verbs a host performs. "Set an API key" is
   *  {@link GuiWindowHost.setApiKey}, the same verb the banner
   *  takes, the two skips write the funnel's flags and Run Setup launches
   *  the window's setup conversation in the body below. */
  readonly onboarding: {
    readonly signInChatGpt: HostVerb<void>;
    readonly openGettingStarted: HostVerb<void>;
  };
  /** The host's code editor, where it has one. Its files are absolute
   *  paths; the body below turns them into the launcher's
   *  project-relative ones. */
  readonly editor?: {
    /** The file the editor shows; null when none is open. */
    readonly currentFile: HostVerb<string | null>;
    /** Every file the editor has open. */
    readonly openedFiles: HostVerb<readonly string[]>;
  };
  /** Move the window's run view between its places, where the host has
   *  two: its editor tab (`popOut`) and its sidebar (`popBack`). */
  readonly placement?: {
    readonly popOut: HostVerb<void>;
    readonly popBack: HostVerb<void>;
  };
  /** Start a project from the project starter (a sample, an Overleaf
   *  clone, an arXiv download). A host without it shows no starter. */
  readonly gettingStarted?: (action: GettingStartedAction) => HostVerb<void>;
  /** The window's other projects, where it holds several: open a folder as
   *  one, and show one it has open. The welcome page offers the folders
   *  other agents' history names only on a host with them. */
  readonly projects?: {
    open(root: string): HostVerb<void>;
    show(root: string): HostVerb<void>;
  };
  /** Show a file a run asks to be opened, built when it is a document. */
  openFile(
    payload: RuntimePresentationEventPayloads['openFile'],
  ): HostPresentation;
  /** What the window's editor does for its project's runs, here or in the
   *  service. Announcing the files a service task wrote is the same on
   *  every host, so the window's opening adds it. */
  readonly window: Omit<WindowHost, 'filesWritten' | 'emit'>;

  readonly runs: {
    /** Bring the host's progress surface into view for a run this window
     *  just started, or name the run in a notice when it cannot; a host
     *  whose surface is always on screen does nothing. */
    revealProgress(config: AgentConfig): Effect.Effect<void, Error>;
    /** Bring the window's run view into view, so a selection reaches the
     *  surface that brings up. */
    showRunView(): Effect.Effect<void, Error>;
  };
  /** Show a directory in the host's file manager. */
  openDirectory(directory: string): HostVerb<void>;
  /** The transcript export's format picker and opener. */
  readonly export: TranscriptExportHost;
}

interface GuiWindowPorts {
  readonly runs: GuiSession;
  readonly roots: WorkspaceRoots;
  /** The folders this host has open, which only it can answer. */
  readonly workspaceRoots: () => HostSnapshot['workspaceRoots'];
  readonly toolEdits: ToolEditApprovalHost;
  /** Whether the user works in this window: only a focused window opens a
   *  new tool edit's diff on its own, and the project's calls go first to
   *  the window that last gained focus. */
  readonly focus: {
    now(): boolean;
    /** Emits when the window gains focus, and on subscribing while it has
     *  it. */
    readonly gained: Stream.Stream<void>;
  };
  /** The one process recorder. */
  readonly draftRequests: HostDraftRequests;
  /** The host's half of the window. */
  readonly host: GuiWindowHost;
}

const done: HostOutcome = Object.freeze({ kind: 'done' } as const);

/**
 * Open a window of `ports.runs` for the caller's scope. The bridge has a
 * scope of its own, closed off the window's release: it waits for the
 * requests in flight when it closes, up to the session's close deadline, and
 * a launch answers once it starts, so a window that closes neither waits for a
 * run to end nor stops it. The
 * tool-edit previews close with the window, awaited, so their files are gone
 * before the window's release returns.
 */
export const openGuiWindow = Effect.fn('openGuiWindow')(function* (
  ports: GuiWindowPorts,
) {
  const { runs, roots, host } = ports;
  const { session } = runs;
  // The project's `.env` over the process's: what this window asks about its
  // project (model options, a polish's helper model) answers from it, as the
  // project's runs do.
  const env = workspaceEnvironmentLayer(roots.workspace);
  const bridgeScope = yield* Scope.make();
  yield* Effect.addFinalizer(() =>
    Effect.asVoid(Effect.forkDetach(Scope.close(bridgeScope, Exit.void))),
  );
  // cast: the table holds TeXRA's list as listed, each entry a `TexraPlugin`.
  const plugins = [
    ...(yield* ToolRegistry).entries.values(),
  ] as readonly TexraPlugin[];
  const snapshot = yield* openHostSnapshotSource({
    workspaceRoots: ports.workspaceRoots,
    project: projectDisplayOf(roots.storage, roots.workspace),
    tools: {
      icons: Object.fromEntries(
        plugins.flatMap((plugin) => Object.entries(plugin.icons ?? {})),
      ),
      terminalOutput: plugins.flatMap((plugin) => plugin.terminalOutput ?? []),
    },
    root: roots.workspace,
    stores: roots,
    opensProjects: host.projects !== undefined,
    // A host with no getting-started page has setup surfaces of its own.
    setupNotices: host.gettingStarted !== undefined,
  });
  const draftRequests = yield* ports.draftRequests.attach(roots);
  yield* Effect.forkScoped(
    Stream.runForEach(ports.draftRequests.recording, snapshot.setRecording),
  );
  const bridge = yield* SessionBridge.make({
    session,
    host: snapshot.changes,
    handleHostCommand: handle,
    onPortClosed: draftRequests.closePort,
  }).pipe(Scope.provide(bridgeScope));

  // The window is its project's window wherever its runs run: here,
  // through this process's own windows, or in the service, whose runs ask
  // it for the same. Its own failures before a run opens, it presents
  // itself.
  const workspace = roots.workspace ?? roots.storage;
  const signals = yield* AppSignals;
  const secrets = yield* Secrets;
  // A notice's buttons run the verbs the window's requests run. The session
  // forks a notice outside any request, so the key store the set-key verb
  // reads is handed over here.
  const notices: PresentationEventHandlers<
    RuntimePresentationEventPayloads,
    HostPresentation
  > = {
    openFile: host.openFile,
    ...windowNotices({
      ask: host.ask,
      setApiKey: host.setApiKey().pipe(Effect.provideService(Secrets, secrets)),
      // The button was pressed, so a guide that does not open is said in
      // the window.
      openGuide: (page) =>
        host
          .openExternal(texraGuideUrl(page))
          .pipe(
            Effect.tapError((failed) => host.notify('error', failed.message)),
          ),
      globalState: roots.globalState,
    }),
  };
  const window: WindowHost = {
    ...host.window,
    emit: (event, payload) => notices[event](payload),
    // What a service task wrote is announced as a task here announces it:
    // the host's file tree or decorations follow the signal.
    filesWritten: (absolutePaths) =>
      signals.emit('workspaceFilesWritten', {
        absolutePaths: [...absolutePaths],
      }),
  };
  const present = presenterOn(window);
  yield* Effect.forkScoped(
    attachWindowHost(runs.link, workspace, window, ports.focus.gained),
  );
  // The banner says where the window's tasks run when it is not where the
  // user expects: a folder's tasks running here, because the service was
  // out of reach at open; or, while a service window's link holds no
  // service, why (reaching it again, or refused by a newer TeXRA), so the
  // view never sits frozen without saying so.
  const { where } = runs;
  if (where === 'service')
    yield* Effect.forkScoped(
      Stream.runForEach(linkOutage(runs.link), (reason) =>
        snapshot.setServiceBanner(
          reason === null ? null : { kind: 'offline', reason },
        ),
      ),
    );
  else if (where.local !== null)
    yield* snapshot.setServiceBanner({ kind: 'local', reason: where.local });

  const toolEditApprovals = new ToolEditApprovalController({
    host: ports.toolEdits,
    notify: host.notify,
    focused: () => ports.focus.now(),
    session,
    roots,
  });
  yield* Effect.forkScoped(toolEditApprovals.follow);

  /** One program per request, over this session's rooted filesystems and
   *  its project's `.env`: the root a request writes under is chosen here,
   *  at the window's edge, once for the whole dispatch. */
  const requestLayer = Layer.merge(sessionFsLayer(roots), env);
  const runActions = createHostRunActions({
    // A run this window started is in the window's view before it is in a
    // surface's, whose frames are cut from the session after it: each
    // surface selects the run once its own view holds its activation.
    launched: (run) =>
      Effect.sync(() =>
        bridge.surfaceAction({
          kind: 'selectOnArrival',
          runId: run.runId,
          cursor: run.activation,
        }),
      ),
    present,
    session,
  });
  // The reveal, and the toast it falls back to, outlive the launch request
  // and live as long as the window: nothing waits on a person dismissing a
  // notice, and a failed reveal is a diagnostic for a run already started.
  const windowScope = yield* Effect.scope;
  const runValidated: HostRunActions['runValidated'] = (config, options) =>
    runActions.runValidated(config, options).pipe(
      Effect.tap(() =>
        Effect.forkIn(
          host.runs.revealProgress(config).pipe(
            Effect.ignore({
              log: 'Warn',
              message: 'Revealing the progress view',
            }),
          ),
          windowScope,
        ),
      ),
    );
  const runSetup = yield* openWindowSetup({
    session,
    roots,
    start: runValidated,
    present,
    notify: host.notify,
    showRun: (runId) =>
      host.runs
        .showRunView()
        .pipe(
          Effect.andThen(
            Effect.sync(() => bridge.surfaceAction({ kind: 'select', runId })),
          ),
        ),
    // A previous "Skip for now" is cleared so the card shows again; after a
    // finished task the credential-lost banner stands in its place.
    showConnectModel: setOnboardingDeclined(roots.globalState, false).pipe(
      Effect.andThen(host.runs.showRunView()),
      Effect.andThen(
        Effect.sync(() => bridge.surfaceAction({ kind: 'selectNew' })),
      ),
    ),
  });
  const apiKeyRetry = new ProgressApiKeyRetryController({
    // The set-key verb either runs or faults, so its failure is the one
    // failure, as `ApiKeyPromptFailed`.
    promptForApiKey: (provider) =>
      host.setApiKey(provider).pipe(
        Effect.provide(requestLayer),
        Effect.mapError(
          (failure) =>
            new ApiKeyPromptFailed({
              provider,
              message: 'The host could not ask for a provider API key.',
              cause: failure,
            }),
        ),
      ),
    session,
  });
  const exportTranscript = (runId: RunId) =>
    exportRunTranscript(runId, {
      pickFormat: host.export.pickFormat,
      openPath: host.export.openPath,
      notify: host.notify,
      roots,
      session,
    });
  /**
   * One program per request: it runs on the fiber the window's dispatch
   * already owns and finishes nothing, so its failure reaches the bridge's
   * view as the value the port carried.
   */
  function answer(request: HostCommand, port: string): HostVerb<HostOutcome> {
    return Effect.gen(function* () {
      switch (request.kind) {
        case 'pickFiles': {
          const paths = yield* pickLauncherFiles(
            roots.workspace,
            request.fileType,
            host.openFiles,
          );
          if (paths === null) return yield* new Cancelled();
          return { kind: 'files', paths } satisfies HostOutcome;
        }
        case 'openFile': {
          // An absolute path opens as is; a relative one names a file of
          // this session's workspace.
          const absolutePath = path.isAbsolute(request.path)
            ? request.path
            : yield* (yield* WorkspaceFs)
                .resolve(request.path)
                .pipe(
                  Effect.mapError((cause) => hostFailure('openFile', cause)),
                );
          yield* host.openPath(absolutePath, request.line);
          return done;
        }
        case 'workspaceFile':
          return yield* answerWorkspaceFile(request.action, runs.writeFile);
        case 'openLabel': {
          // The search is the body's; the host only opens the match.
          const opened = yield* findLabelInWorkspace(
            roots.workspace,
            request.label,
            (absolutePath, line) => host.openPath(absolutePath, line),
          );
          if (!opened) {
            return yield* new Rejected({
              reason: `No file defines the label ${request.label}.`,
            });
          }
          return done;
        }
        case 'useCurrentFile': {
          const currentPath = yield* (yield* bound(
            host.editor,
            "The editor's current file",
          )).currentFile;
          if (!currentPath)
            return yield* new Rejected({
              reason:
                'No file is currently open or the file is outside this project.',
            });
          // Project-relative inside the project, absolute outside it or
          // with no folder open.
          const current = workspaceRelativePath(roots.workspace, currentPath);
          return { kind: 'files', paths: [current] };
        }
        case 'addOpenedFiles': {
          const opened = yield* (yield* bound(
            host.editor,
            "The editor's open files",
          )).openedFiles;
          // A file open in two tabs is listed once.
          const paths = new Set(
            opened.map((file) => workspaceRelativePath(roots.workspace, file)),
          );
          return {
            kind: 'files',
            paths: [...paths].filter(
              fieldTakes(getIncludedExtensions(request.fileType)),
            ),
          };
        }
        case 'openRunStorage': {
          const runDirectory = runDirUnder(roots.storage, request.runId);
          yield* (yield* FileSystem.FileSystem)
            .makeDirectory(runDirectory, { recursive: true })
            .pipe(
              Effect.mapError(
                (cause) =>
                  new Rejected({
                    reason: `Failed to open run folder: ${toErrorMessage(cause)}`,
                  }),
              ),
            );
          yield* host.openDirectory(runDirectory);
          return done;
        }
        case 'attachDroppedFiles': {
          const attached = yield* attachDroppedFiles(
            roots.workspace,
            request.paths,
            getIncludedExtensions(request.category),
          );
          if (attached.paths.length > 0 && attached.rejectedCount > 0) {
            yield* host.notify(
              'info',
              `Attached ${formatResultCount(attached.paths.length, 'dropped file')}; skipped ${formatResultCount(attached.rejectedCount, 'unsupported, folder, or out-of-project item')}.`,
            );
          }
          return { kind: 'files', paths: attached.paths };
        }
        case 'launch': {
          // A working directory must be the window's workspace or one of the
          // host's open workspace folders, as the composer lists them (the
          // desktop lists none: its window is its project).
          const asked = request.launch.workingDirectory.trim();
          const folders = [
            roots.workspace,
            ...ports.workspaceRoots().map((folder) => folder.value),
          ];
          if (
            asked !== '' &&
            !folders.some(
              (folder) =>
                folder !== undefined &&
                path.resolve(folder) === path.resolve(asked),
            )
          )
            return yield* new Rejected({
              reason:
                'Choose one of the open project folders as the working directory.',
            });
          const config = yield* prepareSurfaceLaunch(request, roots);
          // The launcher has told, in this window, why a run did not start:
          // `Cancelled` is the answer the form shows nothing for, and it keeps
          // the instruction to send again.
          yield* runValidated(config).pipe(
            Effect.mapError(() => new Cancelled()),
          );
          return done;
        }
        case 'resume':
          yield* runActions.resume(request.runId);
          return done;
        case 'runAgain': {
          // The form opens on the run's setup; the person changes it and
          // starts it, so nothing launches here.
          const form = launchFormOf(yield* runActions.runAgain(request.runId));
          bridge.surfaceAction({ kind: 'selectNew' });
          bridge.surfaceAction({ kind: 'launch', patch: form });
          return done;
        }
        case 'fork': {
          const forked = yield* runActions.fork(request.runId, request.at);
          const { draft } = request;
          if (draft !== undefined) {
            // The composer keeps an image while its text holds the image's
            // `[name]` chip, the attached file's name. A send from the CLI
            // names it `[Image #N]` instead, so a missing chip is added.
            const images = (request.media ?? []).map((media) => ({
              fileName: media.name,
              media,
            }));
            const chips = images
              .map(({ fileName }) => `[${fileName}]`)
              .filter((chip) => !draft.includes(chip));
            bridge.surfaceAction({
              kind: 'draft',
              runId: forked,
              text: [draft, ...chips].join(' '),
              images,
            });
          }
          bridge.surfaceAction({ kind: 'select', runId: forked });
          return done;
        }
        case 'useOwnApiKey':
          yield* apiKeyRetry.useOwnApiKey(request);
          return done;
        case 'record':
        case 'polish':
        case 'savePastedImage':
          return yield* draftRequests.handle(request, port);
        case 'refreshUsage':
          if (request.force)
            yield* PlanQuotas.use((quotas) => quotas.invalidate());
          yield* snapshot.refreshUsage;
          return done;
        case 'dismissBanner':
          yield* snapshot.dismissBanner(request.banner);
          return done;
        case 'toolEdit':
          yield* toolEditApprovals.handleAction(request);
          return done;
        case 'exportTranscript':
          if (!session.view.current().runs.has(request.runId))
            return yield* new Unavailable({
              runId: request.runId,
              reason: 'The run is no longer open.',
            });
          yield* exportTranscript(request.runId);
          return done;
        case 'openSettings':
          yield* host.openSettings(request.target);
          return done;
        case 'popOut':
          yield* (yield* bound(host.placement, 'Pop-out to editor')).popOut;
          return done;
        case 'popBack':
          yield* (yield* bound(host.placement, 'Pop-out to editor')).popBack;
          return done;
        case 'gettingStarted':
          yield* (yield* bound(host.gettingStarted, 'Starting a project'))(
            request.action,
          );
          return done;
        case 'setReasoningLevel':
          yield* setReasoningLevel(roots.globalState, {
            modelName: request.model,
            level: request.level,
          });
          return done;
        case 'apiKeyBanner':
          yield* request.action === 'set'
            ? host.setApiKey()
            : openLink(
                host.openExternal,
                texraGuideUrl('installation', 'setting-up-api-keys'),
              );
          return done;
        case 'recheckDependencies':
          yield* snapshot.refreshHostBanners;
          return done;
        case 'openInstallGuide':
          // Every dependency the banner lists installs from the one guide
          // page.
          yield* openLink(host.openExternal, texraGuideUrl('installation'));
          return done;
        case 'onboarding':
          switch (request.action) {
            case 'signInChatGpt':
              yield* host.onboarding.signInChatGpt;
              return done;
            case 'setApiKey':
              yield* host.setApiKey();
              return done;
            case 'skip':
              yield* setOnboardingDeclined(roots.globalState, true);
              return done;
            case 'runSetup':
              yield* runSetup;
              return done;
            case 'skipSetup':
              yield* setFirstRunDone(roots.globalState);
              return done;
            case 'openGettingStarted':
              yield* host.onboarding.openGettingStarted;
              return done;
            case 'findProjects':
              // Only a host that can open what is found reads the history.
              yield* bound(host.projects, 'Opening another project');
              yield* snapshot.findProjects.pipe(
                Effect.mapError(
                  (cause) =>
                    new Rejected({
                      reason: `Your ${HISTORY_SOURCES} history could not be read: ${cause.message}`,
                    }),
                ),
              );
              return done;
          }
          return done;
        case 'openFoundProjects': {
          const projects = yield* bound(
            host.projects,
            'Opening another project',
          );
          const opened: string[] = [];
          const outcome = yield* Effect.exit(
            snapshot.openFoundProjects(request.paths, (path) =>
              Effect.andThen(
                projects.open(path),
                Effect.sync(() => opened.push(path)),
              ),
            ),
          );
          // The window shows the first folder that opened, also when a
          // later one did not open.
          const [first] = opened;
          if (first !== undefined) yield* projects.show(first);
          yield* outcome;
          return done;
        }
      }
    });
  }
  function handle(
    request: HostCommand,
    port: string,
  ): Effect.Effect<HostOutcome, HostCommandFailure, ProcessServices> {
    return Effect.provide(answer(request, port), requestLayer);
  }

  return {
    bridge,
    snapshot,
    runValidated,
    runSetup,
  };
});
