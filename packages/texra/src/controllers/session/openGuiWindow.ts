/**
 * A GUI window of one session, as both GUI hosts build it: the session
 * bridge its surfaces subscribe to, its host snapshot, its tool-edit view,
 * its attachment as the project's window, its run actions, its file actions,
 * its transcript export, and the `host.request` body both hosts answer
 * through: one switch, one case order, one wire contract, over a table each
 * host fills with the verbs it actually performs ({@link GuiWindowHost}). The
 * policy (the order, the guards, the rejection wording, the guide pages) lives
 * here once, and the difference between the hosts is the table. A verb only
 * some hosts have (the editor's files, the tab pop-out, the getting-started
 * commands) is an optional member, and the body refuses a request for one a
 * host leaves out.
 */
import * as path from 'node:path';

import {
  Deferred,
  Effect,
  Exit,
  FileSystem,
  Option,
  Scope,
  Semaphore,
  Stream,
} from 'effect';

import type { Session, WorkspaceRoots } from '@texra-ai/worldline';
import {
  presenterOn,
  presentRunFailure,
  workspaceEnvironmentLayer,
  type ProcessServices,
  setReasoningLevel,
} from '@texra-ai/worldline/host';
import {
  isSamePath,
  readNormalizedFile,
  workspaceRelativePath,
} from '@texra-ai/worldline/node';
import {
  AppSignals,
  AppState,
  Settings,
  buildDiffHunks,
  countLineChanges,
  runDirUnder,
  undoHunks,
} from '@texra-ai/worldline/plugins';
import { getIncludedExtensions } from '@texra/common/files/fileTypeUtils';
import { BOT_MODEL } from '@texra/model/modelOptions';
import type {
  GettingStartedAction,
  HostCommand,
} from '@texra/shared/session/hostRequest';
import type { HostSnapshot } from '@texra/shared/session/hostSnapshot';
import type { PageReport } from '@texra/shared/session/livePage';
import { messageDraft } from '@texra/shared/session/surface';
import type { SettingsTarget } from '@texra/shared/settingsView/settingsTarget';
import type { HostOutcome } from '@texra/shared/session/sessionFrames';
import type { Dialogs, ExternalOpener, HostFailed } from '@texra/hosts/uiHosts';
import { ResourcesRoot } from '@texra/hosts/resourcesRoot';
import {
  ToolEditApprovalController,
  type ToolEditApprovalHost,
} from '@texra/controllers/approval/ToolEditApprovalController';
import {
  attachDroppedFiles,
  fieldTakes,
} from '@texra/controllers/session/droppedFiles';
import {
  launchFormOf,
  prepareSurfaceLaunch,
} from '@texra/controllers/session/surfaceLaunch';
import { exportRunTranscript } from '@texra/controllers/export/exportTranscript';
import type { TranscriptFormat } from '@texra/controllers/export/renderTranscript';
import type { WindowHost } from '@texra/controllers/server/windowHost';
import { texraGuideUrl } from '@ui/copy/guide';
import { pickLauncherFiles, type OpenFilesDialog } from './launcherFilePicker';
import { createHostRunActions, type HostRunActions } from './hostRunActions';
import { forkRun } from './runActionPolicy';
import {
  openHostSnapshotSource,
  type ProjectOpener,
  type RunsWhere,
} from './hostSnapshotSource';
import {
  SessionBridge,
  type AttachedPort,
  whileAttached,
} from './SessionBridge';
import { findLabelInWorkspace } from './workspaceFileOptions';
import { windowNotices, type AskNotice } from './windowNotices';
import { answerWorkspaceFile } from './workspaceFileRequest';
import type { WriteProjectFile } from '@texra/controllers/session/projectFileWrite';
import type {
  AgentConfig,
  LineChanges,
  RunId,
  SubscriptionAuthProvider,
} from '@texra-ai/worldline/schemas';
import {
  heldRuns,
  runViewOf,
  formatResultCount,
  Cancelled,
  Rejected,
  Unavailable,
} from '@texra-ai/worldline/schemas';
import type { HostDraftRequests } from './hostDraftRequests';
import {
  setFirstRunDone,
  setOnboardingDeclined,
} from '@texra/controllers/onboarding/onboardingFunnel';
import { Bot } from '@texra/tools/CoordinateTool';
import {
  entryAgent,
  SETUP_AGENT_NAME,
  SETUP_INSTRUCTION,
} from '@texra/agent/entryAgent';
import { resolveSetupLaunchModel } from '@texra/model/setupCredentialAccess';
import {
  hostFailed,
  hostFailure,
  type HostCommandFailure,
  type HostVerb,
} from '@texra/controllers/session/hostCallFailure';

/** A window's runs: its project's session, wherever its runs run (here,
 *  or in the background service), and how the window offers its host to
 *  them. */
export interface GuiSession {
  readonly session: Session;
  /** Attach the window's host for the caller's scope, to the service or to
   *  this process's windows, where the runs run; `focused` emits when the
   *  window gains focus. Returns once the host is attached, or the link
   *  refused it. */
  readonly attachHost: (
    window: WindowHost,
    focused: Stream.Stream<void>,
  ) => Effect.Effect<void, never, Scope.Scope>;
  /** Where the runs run, decided once at open. */
  readonly where: RunsWhere;
  /** The write of a project file on a person's word (the editor's save, an
   *  accept), run where the runs run: one process reads, decides and writes
   *  a file, under one write lane. */
  readonly writeFile: WriteProjectFile;
}

/** A host's optional verb, or the rejection naming what it would have done. */
const bound = <A>(verb: A | undefined, label: string) =>
  verb === undefined
    ? Effect.fail(
        new Rejected({ reason: `${label} is not available in this app.` }),
      )
    : Effect.succeed(verb);

/** A finished edit as a host's diff view shows it. */
interface FinishedEdit {
  readonly absolutePath: string;
  /** The path as the transcript names it. */
  readonly path: string;
  readonly before: string;
  readonly now: string;
  readonly lineChanges: LineChanges;
}

/**
 * What a host does for its window: the verbs behind the `host.request` body,
 * and what its notices, run view, file actions and transcript export do.
 * Every member is a capability the host performs; nothing here decides
 * anything, which is the point: the decision -- the order, the guard, the
 * rejection wording -- is in the one body below.
 */
export interface GuiWindowHost {
  /** The window's notices. */
  readonly notify: Dialogs['notify'];
  /** A notice with one button per label, behind the failure and
   *  instruction notices the body words and wires. */
  readonly ask: AskNotice;
  /** Open a file by its absolute path, at a line when one is named. */
  openPath(absolutePath: string, line: number | undefined): HostVerb<void>;
  /** Show finished edits in the host's diff view: the file as it stands
   *  (`now`) beside the same file with the edits taken back out. */
  showEdit(edit: FinishedEdit): HostVerb<void>;
  /** The host's native dialog that opens several files, behind the
   *  launcher's file picker. */
  readonly openFiles: OpenFilesDialog;
  /** Settings at a target, or where it was last left without one. It
   *  needs no service, so a notice's button, which runs outside a request,
   *  can open it too. */
  openSettings(
    target: SettingsTarget | undefined,
  ): Effect.Effect<void, HostCommandFailure>;
  /** Open a web address in the browser. A failed open reaches the surface
   *  as a rejection naming the address. */
  readonly openExternal: ExternalOpener['openExternal'];
  /** The welcome page's verbs a host performs. "Set an API key" opens
   *  the settings' API keys, as the banner's button does
   *  ({@link SET_API_KEY_TARGET}), the two skips write the funnel's flags and
   *  Run Setup launches the window's setup conversation in the body below. */
  readonly onboarding: {
    signInSubscription(provider: SubscriptionAuthProvider): HostVerb<void>;
  };
  /** Every file the host's code editor has open, where it has one, as
   *  absolute paths; the body below turns them into the launcher's
   *  project-relative ones. */
  readonly openedFiles?: HostVerb<readonly string[]>;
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
  readonly projects?: ProjectOpener;
  /** What the window's editor does for its project's runs, here or in the
   *  service. Announcing the files a service task wrote and drawing a page
   *  are the same on every host, so the window's opening adds them. */
  readonly window: Omit<WindowHost, 'filesWritten' | 'emit' | 'drawPage'>;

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
  /** The transcript export's format picker; a cancelled pick answers
   *  `undefined`. The export opens what it wrote with the verbs above. */
  readonly pickExportFormat: Effect.Effect<
    TranscriptFormat | undefined,
    HostFailed
  >;
}

interface GuiWindowPorts {
  readonly runs: GuiSession;
  readonly project?: HostSnapshot['project'];
  readonly roots: WorkspaceRoots;
  /** The folders this host has open, which only it can answer. */
  readonly workspaceRoots: () => HostSnapshot['workspaceRoots'];
  /** Emits when the host's folders change. */
  readonly workspaceRootsChanged: Stream.Stream<unknown>;
  /** Emits when the project's files change on disk outside TeXRA. */
  readonly filesChanged: Stream.Stream<unknown>;
  readonly toolEdits: ToolEditApprovalHost;
  /** Whether the user works in this window: only a focused window opens a
   *  new tool edit's diff on its own, and the project's calls go first to
   *  the window that last gained focus. */
  readonly focus: {
    now(): boolean;
    /** Emits when the window gains focus. */
    readonly gained: Stream.Stream<void>;
  };
  /** The one process recorder. */
  readonly draftRequests: HostDraftRequests;
  /** The host's half of the window. */
  readonly host: GuiWindowHost;
}

const done: HostOutcome = Object.freeze({ kind: 'done' } as const);

/** Where every host asks for a provider API key: the settings' key list,
 *  whose rows prompt for one key each. */
const SET_API_KEY_TARGET: SettingsTarget = 'models/keys';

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
  const snapshot = yield* openHostSnapshotSource({
    workspaceRoots: ports.workspaceRoots,
    hasEditor: host.openedFiles !== undefined,
    workspaceRootsChanged: ports.workspaceRootsChanged,
    filesChanged: ports.filesChanged,
    roots,
    projects: host.projects,
    project: ports.project,
    // A host with no getting-started page has setup surfaces of its own.
    setupNotices: host.gettingStarted !== undefined,
    where: runs.where,
    recordingTarget: ports.draftRequests.recordingFor(roots.storage),
  });
  const bridge = yield* SessionBridge.make({
    session,
    host: snapshot.changes,
    handleHostCommand: handle,
  }).pipe(Scope.provide(bridgeScope));

  // The window is its project's window wherever its runs run: here,
  // through this process's own windows, or in the service, whose runs ask
  // it for the same. Its own failures before a run opens, it presents
  // itself.
  const signals = yield* AppSignals;
  // The packaged trace-viewer bundle a transcript export embeds.
  const resourcesRoot = yield* ResourcesRoot;
  const appState = yield* AppState;
  // A notice's buttons run the verbs the window's requests run.
  const notices = windowNotices({
    ask: host.ask,
    setApiKey: host.openSettings(SET_API_KEY_TARGET),
    // The button was pressed, so a guide that does not open is said in
    // the window.
    openGuide: (page) =>
      host
        .openExternal(texraGuideUrl(page))
        .pipe(
          Effect.tapError((failed) => host.notify('error', failed.message)),
        ),
    state: appState,
  });
  // The pages the window's runs asked it to draw, by the id each answer names.
  const looks = new Map<string, Deferred.Deferred<PageReport>>();
  const window: WindowHost = {
    ...host.window,
    drawPage: Effect.fnUntraced(function* (look) {
      const noView = new Unavailable({
        reason:
          'No TeXRA view is open to draw the page. It is drawn when the user opens the message that shows it.',
      });
      // A view that closes before it answers is not asked any longer. The
      // wait runs in the view's scope, so its entry lives as long as it does:
      // a view that loses a race still ends it with its late answer.
      const lookIn = Effect.fnUntraced(function* (port: AttachedPort) {
        const id = crypto.randomUUID();
        const drawn = yield* Deferred.make<PageReport>();
        looks.set(id, drawn);
        port.surfaceAction({ kind: 'drawPage', id, look });
        return yield* Deferred.await(drawn).pipe(
          Effect.ensuring(Effect.sync(() => looks.delete(id))),
          whileAttached(port.scope),
        );
      });
      const views = bridge.attached();
      if (views.length === 0) return yield* noView;
      // Any view can draw a new copy, and a hidden one is slow to.
      if (look.open === undefined)
        return yield* Effect.raceAll(views.map(lookIn)).pipe(
          Effect.catchTag('Cancelled', () => Effect.fail(noView)),
        );
      // The sidebar and the editor tab can show different conversations, or
      // two copies of one page. The script runs in the first that has it.
      const onScreen: string[] = [];
      for (const view of views) {
        const report = yield* Effect.option(lookIn(view));
        if (Option.isNone(report)) continue;
        if (report.value.onScreen === undefined) return report.value;
        onScreen.push(...report.value.onScreen);
      }
      return yield* new Unavailable({
        reason: `The user does not have ${look.open} on screen. On screen now: ${onScreen.join(', ') || 'no page'}.`,
      });
    }),
    emit: (event, payload) => notices[event](payload),
    // What a service task wrote is announced as a task here announces it:
    // the host's file tree or decorations follow the signal.
    filesWritten: (absolutePaths) =>
      signals.emit('workspaceFilesWritten', {
        absolutePaths: [...absolutePaths],
      }),
  };
  const present = presenterOn(window);
  // Each subscription (a reconnect starts one) is told the focus the window
  // has now, never one it had before.
  const focused = Stream.suspend(() =>
    ports.focus.now()
      ? Stream.concat(Stream.succeed(undefined), ports.focus.gained)
      : ports.focus.gained,
  );
  yield* Effect.forkScoped(runs.attachHost(window, focused));

  const toolEditApprovals = new ToolEditApprovalController({
    host: ports.toolEdits,
    notify: host.notify,
    focused: () => ports.focus.now(),
    session,
    roots,
  });
  yield* Effect.forkScoped(toolEditApprovals.follow);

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
  // Every entry point uses the same launcher. Do not start a second install
  // while the first is resolving credentials or already running.
  const setupLane = yield* Semaphore.make(1);
  const runSetup = Effect.gen(function* () {
    for (const live of heldRuns(session.view.current().listing)) {
      if (
        live.identity.kind !== 'agent' ||
        live.identity.agent !== SETUP_AGENT_NAME
      )
        continue;
      yield* host.runs.showRunView();
      bridge.surfaceAction({ kind: 'select', runId: live.id });
      return;
    }
    const model = yield* resolveSetupLaunchModel(roots.config);
    if (model === null) {
      yield* setOnboardingDeclined(appState, false);
      yield* host.runs.showRunView();
      bridge.surfaceAction({ kind: 'selectNew' });
      return;
    }
    const run = yield* runValidated({
      ...entryAgent(SETUP_AGENT_NAME),
      model,
      inputFiles: [],
      contextFiles: [],
      mediaFiles: [],
      skills: [],
      instruction: SETUP_INSTRUCTION,
    }).pipe(
      // runValidated has already presented a rejected launch.
      Effect.catch(() => Effect.undefined),
    );
    if (run)
      yield* Effect.forkIn(
        run.result.pipe(
          Effect.ignore({ log: 'Warn', message: 'Reading the setup result' }),
        ),
        windowScope,
      );
  }).pipe(
    setupLane.withPermitsIfAvailable(1),
    Effect.asVoid,
    // The editor's setup command runs this outside a request, whose layer
    // would bring the project's `.env`.
    Effect.provide(env),
    Effect.catch((error) =>
      error instanceof Cancelled
        ? Effect.void
        : presentRunFailure(present, error, 'Could not start setup: '),
    ),
  );
  /**
   * One program per request: it runs on the fiber the window's dispatch
   * already owns and finishes nothing, so its failure reaches the bridge's
   * view as the value the port carried.
   */
  function handle(
    request: HostCommand,
    owner: Scope.Scope,
  ): Effect.Effect<HostOutcome, HostCommandFailure, ProcessServices> {
    /** The directory the relative paths and labels of `runId` are from: the
     *  one its calls run in, or else the project folder. */
    const directoryOf = Effect.fnUntraced(function* (runId?: RunId) {
      if (runId === undefined) return roots.workspace;
      const run = runViewOf(session.view.current().listing, runId);
      if (!run)
        return yield* new Unavailable({
          reason: 'This task is no longer available.',
        });
      return run.workingDirectory ?? roots.workspace;
    });
    // The requests answered here need no synchronous read of the project's
    // .env: a listing, a read, a save.
    if (request.kind === 'readMedia')
      return session.readMedia(request.media).pipe(
        Effect.map((base64) => ({
          kind: 'image' as const,
          url: `data:${request.media.mimeType};base64,${base64}`,
        })),
        Effect.mapError((cause) => hostFailure('readMedia', cause)),
      );
    if (request.kind === 'pageDrawn')
      return Effect.gen(function* () {
        const look = looks.get(request.id);
        if (look) yield* Deferred.succeed(look, request.report);
        return done;
      });
    if (request.kind === 'workspaceFile') {
      const { action } = request;
      return directoryOf(
        action.kind === 'readImage' ? action.runId : undefined,
      ).pipe(
        Effect.flatMap((directory) =>
          answerWorkspaceFile(directory, action, runs.writeFile),
        ),
      );
    }
    if (request.kind === 'readJobResult')
      return Effect.gen(function* () {
        const { run } = request;
        const end = yield* session.records
          .readRunEnd(run)
          .pipe(
            Effect.mapError((cause) => hostFailure('readJobResult', cause)),
          );
        if (!end)
          return yield* new Unavailable({
            reason: 'This result is no longer available.',
          });
        return {
          kind: 'text',
          text: end.output.response,
        } satisfies HostOutcome;
      });
    if (request.kind === 'readLatestReply')
      return session.records.readLatestReply(request.run).pipe(
        Effect.map((reply) => ({
          kind: 'text' as const,
          // Its first paragraph of prose says what it came to. A heading, a
          // table, a code block or a displayed formula does not.
          text:
            reply
              ?.split(/\n\s*\n/)
              .find((part) => !/^(?:#|```|\||\$\$|\\\[|!\[)/.test(part)) ?? '',
        })),
        Effect.mapError((cause) => hostFailure('readLatestReply', cause)),
      );
    const absolutePathOf = Effect.fnUntraced(function* (
      file: string,
      runId?: RunId,
    ) {
      if (path.isAbsolute(file)) return file;
      const directory = yield* directoryOf(runId);
      if (directory === undefined)
        return yield* new Unavailable({
          reason: 'Open a project folder first.',
        });
      return path.join(directory, file);
    });
    const answer: HostVerb<HostOutcome> = Effect.gen(function* () {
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
        case 'openFile':
          yield* host.openPath(
            yield* absolutePathOf(request.path, request.runId),
            request.line,
          );
          return done;
        case 'showEdit': {
          const absolutePath = yield* absolutePathOf(
            request.path,
            request.runId,
          );
          const now = yield* FileSystem.FileSystem.use((fs) =>
            readNormalizedFile(fs, absolutePath),
          ).pipe(Effect.mapError((cause) => hostFailure('showEdit', cause)));
          // Taken back out newest first, the edits leave the file as it
          // was before the oldest of them.
          const before = request.edits.reduceRight<string | undefined>(
            (text, hunks) =>
              text === undefined ? undefined : undoHunks(text, hunks),
            now,
          );
          if (before === undefined)
            return yield* new Rejected({
              reason: `${request.path} has changed where it was edited, so the diff can no longer be shown.`,
            });
          yield* host.showEdit({
            absolutePath,
            path: request.path,
            before,
            now,
            // Counted over the whole change: two edits to one line are one
            // changed line.
            lineChanges: countLineChanges(buildDiffHunks(before, now).hunks),
          });
          return done;
        }
        case 'openLabel': {
          // The search is the body's; the host only opens the match.
          const opened = yield* findLabelInWorkspace(
            yield* directoryOf(request.runId),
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
        case 'addOpenedFiles': {
          const opened = yield* yield* bound(
            host.openedFiles,
            "The editor's open files",
          );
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
              Effect.mapError((cause) =>
                hostFailed(
                  'openRunStorage',
                  cause,
                  'Could not open run folder',
                ),
              ),
            );
          yield* host.openDirectory(runDirectory);
          return done;
        }
        case 'attachDroppedFiles': {
          const attached = yield* attachDroppedFiles(
            roots.workspace,
            request.paths,
            getIncludedExtensions(request.fileType),
          );
          if (attached.paths.length > 0 && attached.rejectedCount > 0) {
            yield* host.notify(
              'info',
              `Attached ${formatResultCount(attached.paths.length, 'dropped file')}; skipped ${formatResultCount(attached.rejectedCount, 'unsupported item or folder', 'unsupported items or folders')}.`,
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
              (folder) => folder !== undefined && isSamePath(folder, asked),
            )
          )
            return yield* new Rejected({
              reason:
                'Choose one of the open project folders as the working directory.',
            });
          const config = yield* prepareSurfaceLaunch(request);
          // The launcher has told, in this window, why a run did not start:
          // `Cancelled` is the answer the form shows nothing for, and it keeps
          // the instruction to send again.
          const { agent } = request.launch;
          yield* runValidated(
            host.window.coordinate && (agent || !request.launch.chat)
              ? Bot.launch(config, agent)
              : config,
            agent === '' ? undefined : { externalAgent: agent },
          ).pipe(Effect.mapError(() => new Cancelled()));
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
          const { from } = request;
          const { runId, cursor } = yield* forkRun(
            session,
            request.runId,
            from?.at,
          );
          const select = { kind: 'selectOnArrival', runId, cursor } as const;
          bridge.surfaceAction(
            from === undefined
              ? select
              : { ...select, draft: messageDraft(from.draft, from.media) },
          );
          return done;
        }
        case 'polish':
          if (request.runId !== undefined) {
            const { text } = yield* session.request({
              kind: 'run.rewriteDraft',
              runId: request.runId,
              text: request.text,
            });
            return { kind: 'text', text };
          }
          return yield* ports.draftRequests.handle(roots, request, owner);
        case 'record':
        case 'savePastedImage':
          return yield* ports.draftRequests.handle(roots, request, owner);
        case 'agentModels':
        case 'refreshUsage':
        case 'dismissBanner':
        case 'recheckDependencies':
        case 'openFoundProjects':
          yield* snapshot.answer(request);
          return done;
        case 'toolEdit':
          yield* toolEditApprovals.handleAction(request);
          return done;
        case 'exportTranscript':
          if (!runViewOf(session.view.current().listing, request.runId))
            return yield* new Unavailable({
              reason: 'The run is no longer open.',
            });
          yield* exportRunTranscript(request.runId, {
            pickFormat: host.pickExportFormat,
            openPath: (file) => host.openPath(file, undefined),
            openExternal: host.openExternal,
            notify: host.notify,
            session,
          }).pipe(Effect.provideService(ResourcesRoot, resourcesRoot));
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
        case 'setBotModel':
          if (!ports.project?.bot)
            return yield* new Rejected({
              reason: 'Open Bot to change its model.',
            });
          if (request.runId)
            yield* session.request({
              kind: 'run.model',
              runId: request.runId,
              model: request.model,
            });
          yield* Settings.setState(appState, BOT_MODEL, request.model);
          return done;
        case 'setReasoningLevel':
          yield* setReasoningLevel({
            modelName: request.model,
            level: request.level,
          });
          return done;
        case 'openInstallGuide':
          // Every dependency the banner lists installs from the one guide
          // page.
          yield* host.openExternal(texraGuideUrl('installation'));
          return done;
        case 'signInSubscription':
          yield* host.onboarding.signInSubscription(request.provider);
          return done;
        case 'onboarding':
          switch (request.action) {
            case 'setApiKey':
              yield* host.openSettings(SET_API_KEY_TARGET);
              return done;
            case 'skip':
              yield* setOnboardingDeclined(appState, true);
              return done;
            case 'runSetup':
              yield* runSetup;
              return done;
            case 'skipSetup':
              yield* setFirstRunDone(appState);
              return done;
            case 'findProjects':
              yield* snapshot.answer({
                kind: 'onboarding',
                action: 'findProjects',
              });
              return done;
          }
      }
    });
    return Effect.provide(answer, env);
  }

  return {
    bridge,
    snapshot,
    runValidated,
    runSetup,
  };
});
