// The desktop's open projects: one session per open folder, and the
// no-workspace session the window shows before any folder is open. A folder's
// session is the background service's while the app is its client.

import { join } from 'node:path';
import {
  Array as Arr,
  Effect,
  Exit,
  FileSystem,
  PubSub,
  Result,
  Scope,
  Semaphore,
  Stream,
  type Path,
} from 'effect';

import { Sessions } from '@texra-ai/worldline';
import {
  meansAbsent,
  canonicalizeWorkspaceRoot,
} from '@texra-ai/worldline/node';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import {
  AppState,
  GlobalValues,
  withPerKeyLane,
  type PerKeyLane,
} from '@texra-ai/worldline/plugins';
import {
  projectDisplayOf,
  type ProjectDisplay,
} from '@texra/shared/session/hostSnapshot';
import type { ServiceLink } from '@texra/controllers/server/client';
import { HostWindows } from '@texra/controllers/server/hostWindows';
import {
  openProjectRoots,
  openProjectSession,
} from '@texra/controllers/session/openProjectSession';
import type { GuiSession } from '@texra/controllers/session/openGuiWindow';
import { BOT_NAME } from '../shared/desktopCommandSurface.js';
import { openDesktopProjectRecords } from './desktopProjectRecords.js';
import { createBotSlack } from './slack/profile.js';
import { noticeIn } from './desktopDialogs.js';
import type { ConfigStore } from '@texra-ai/worldline/node';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

interface DesktopProjectFacts {
  /** The project's storage root, its name on every renderer message. */
  readonly key: string;
  /** What the rail, notifications and the window title print for it. */
  readonly display: ProjectDisplay;
  /** Its roots; `roots.workspace` is the canonical folder path, undefined
   *  for the no-workspace session. */
  readonly roots: WorkspaceRoots;
  /** Release the session from its owner; finishes once its entry has unwound. */
  dispose(): Effect.Effect<void>;
}

/** Both inbox delivery and opening Bot need the saved run listing
 * before they can select the conversation to continue. */
export const openBotProject = Effect.fn('desktop.openBotProject')(function* (
  projects: DesktopProjectRegistry,
) {
  const project = yield* projects.open(projects.botRoot);
  yield* project.session.view.changes.pipe(
    Stream.filter((view) => !!view.historyId),
    Stream.runHead,
    Effect.timeout('15 seconds'),
  );
  return project;
});

/** An open project: its session opened here, or the service's. */
export type DesktopProject = DesktopProjectFacts & GuiSession;

/** What the window shows and offers, as one value its surfaces follow. */
interface DesktopProjectsState {
  /** Open projects in the order they were opened; the no-workspace session
   *  is not one. */
  readonly open: readonly DesktopProject[];
  /** The open project or no-workspace session the window shows. */
  readonly active: DesktopProject;
  /** Closed projects File > Open Recent offers, the most recently closed
   *  first. The Bot's folder, which has its own entry, is never one. */
  readonly recent: readonly string[];
}

interface DesktopProjectRegistryOptions {
  /** Desktop data root (`~/.texra` in production, the e2e profile otherwise). */
  readonly dataRoot: string;
  /** Roots of the no-workspace session; the process roots. */
  readonly processRoots: WorkspaceRoots;
  /** The fallback project owns its state and session through this one scope. */
  readonly processScope: Scope.Closeable;
  readonly globalConfigStore: ConfigStore;
  /** The app's one attempt to reach the background service. A folder's runs
   *  run here, and its window says why, when it failed. */
  readonly service: Effect.Effect<Result.Result<ServiceLink, Error>>;
}

/** Each window binding and each process notification follows one project
 * from open to close. Both must release it before the next session can take
 * its storage key. An observer is handed every open project when it starts
 * and releases every one when it ends. */
export interface ProjectObserver {
  bind(project: DesktopProject): Effect.Effect<void>;
  release(project: DesktopProject): Effect.Effect<void>;
  show(
    current: DesktopProjectsState,
    previous?: DesktopProjectsState,
  ): Effect.Effect<void>;
}

type FolderServices = FileSystem.FileSystem | Path.Path | ChildProcessSpawner;

export interface DesktopProjectRegistry {
  /** The dedicated working folder for tasks started without choosing a project. */
  readonly botRoot: string;
  readonly slack: ReturnType<typeof createBotSlack>;
  /** Open a folder as a project and remember it for the next launch, or
   *  return the one already open. */
  open(root: string): Effect.Effect<DesktopProject, Error, FolderServices>;
  readonly state: DesktopProjectsState;
  /** Folders saved for next launch, not necessarily running sessions. */
  readonly remembered: Effect.Effect<readonly string[], Error>;
  /** The no-workspace session, open for the process lifetime. */
  readonly fallback: DesktopProject;
  /** Follow each open and close in order, for the caller's scope: the
   *  fallback and each open project are bound first, in the order they
   *  opened, and the scope's close releases each project still bound, the
   *  most recently opened first. */
  observe(observer: ProjectObserver): Effect.Effect<void, never, Scope.Scope>;
  /** Read the state with no change half handed to the observers. */
  readonly withSelection: Semaphore.Semaphore['withPermit'];
  /** Make an open project the one the window shows, and remember it as such;
   *  the one shown already is left as it is. */
  activate(root: string | undefined): Effect.Effect<void, Error>;
  /** {@link open} a folder and {@link activate} it. */
  show(root: string): Effect.Effect<void, Error, FolderServices>;
  /**
   * Close an open project: forget it for the next launch (it joins the recent
   * list, unless it is the Bot's), stop its runs, and show the most recently
   * shown remaining project if it was the active one. `mayClose` is asked once
   * nothing else is left to wait for.
   */
  close(
    root: string,
    mayClose: (project: DesktopProject) => Effect.Effect<boolean, Error>,
  ): Effect.Effect<void, Error>;
  /** Empty File > Open Recent. */
  clearRecent(): Effect.Effect<void, Error>;
  /** Close every session, the most recently opened first, then the
   *  no-workspace session. */
  dispose(): Effect.Effect<void>;
}

/** The folders among `candidates`, once each in their order, the ones that are
 *  gone, and the ones that could not be read (a dead mount), which are not
 *  known to be gone: `kept` is what storage keeps. */
const partitionFolders = Effect.fn('desktopProjects.partitionFolders')(
  function* (candidates: readonly string[]) {
    const fs = yield* FileSystem.FileSystem;
    const roots: string[] = [];
    const missing: string[] = [];
    const unreadable: { readonly root: string; readonly reason: string }[] = [];
    const stats = yield* Effect.forEach(
      new Set(candidates.map(canonicalizeWorkspaceRoot)),
      (root) =>
        Effect.map(
          Effect.result(fs.stat(root)),
          (stat) => [root, stat] as const,
        ),
      { concurrency: 8 },
    );
    for (const [root, stat] of stats) {
      if (Result.isSuccess(stat))
        (stat.success.type === 'Directory' ? roots : missing).push(root);
      else if (meansAbsent(stat.failure)) missing.push(root);
      else {
        const reason = toErrorMessage(stat.failure);
        yield* Effect.logWarning(
          `Cannot read the remembered project ${root}; keeping it for the next launch: ${reason}`,
        );
        unreadable.push({ root, reason });
      }
    }
    const kept = Arr.difference(
      stats.map(([root]) => root),
      missing,
    );
    return { roots, missing, unreadable, kept };
  },
);

/**
 * Open the sessions remembered by the desktop and the no-workspace session.
 * A missing folder leaves the profile. A folder we could not read or open
 * stays in it so a later launch can try again.
 */
export const openDesktopProjectRegistry = Effect.fn(
  'openDesktopProjectRegistry',
)(function* (options: DesktopProjectRegistryOptions) {
  // Check both lists while the process reaches the background service.
  const records = openDesktopProjectRecords(yield* GlobalValues);
  const stored = yield* records.read;
  const [remembered, recent] = yield* Effect.all(
    [partitionFolders(stored.remembered), partitionFolders(stored.recent)],
    { concurrency: 'unbounded' },
  );
  const service = yield* options.service;
  // The process's sessions and windows, which every project opens with.
  const sessions = yield* Sessions;
  const hosts = yield* HostWindows;
  const appState = yield* AppState;
  // A project's warnings outlive its open and end with the process.
  const warn = (message: string) =>
    noticeIn(options.processScope)('warning', message);
  const botRoot = canonicalizeWorkspaceRoot(join(options.dataRoot, 'Personal'));
  /** One session over `roots`, released by closing `scope`. */
  const openProject = (roots: WorkspaceRoots, scope: Scope.Closeable) =>
    openProjectSession(roots, service).pipe(
      Effect.map((opened): DesktopProject => ({
        key: roots.storage,
        display:
          roots.workspace === botRoot
            ? { name: BOT_NAME, root: botRoot, bot: true }
            : projectDisplayOf(roots.workspace),
        roots,
        dispose: () => Scope.close(scope, Exit.void),
        ...opened,
      })),
      Effect.provideService(Sessions, sessions),
      Effect.provideService(HostWindows, hosts),
      Effect.provideService(AppState, appState),
    );
  // One open or close of a root at a time; and one write of the selection
  // and the recent list at a time, across roots.
  const lanes = new Map<string, PerKeyLane>();
  const selectionLane = yield* Semaphore.make(1);
  const fallback = yield* Effect.uninterruptible(
    openProject(options.processRoots, options.processScope).pipe(
      Scope.provide(options.processScope),
      Effect.onError(() => Scope.close(options.processScope, Exit.void)),
    ),
  );
  const openFolder = Effect.fn('desktop.openFolder')(function* (root: string) {
    // The process owns the session even if startup stops before it has
    // handed the registry to the window. Closing a folder releases it early.
    const scope = yield* Scope.fork(options.processScope);
    return yield* Effect.gen(function* () {
      const roots = yield* openProjectRoots(
        options.dataRoot,
        root,
        options.globalConfigStore,
        warn,
      );
      return yield* Effect.uninterruptible(openProject(roots, scope));
    }).pipe(
      Scope.provide(scope),
      Effect.onError(() => Scope.close(scope, Exit.void)),
    );
  });
  const unopenedProjects = [
    ...remembered.missing.map(
      (root) => `${root} — folder not found (removed from list)`,
    ),
    ...remembered.unreadable.map(
      ({ root, reason }) => `${root} — could not read: ${reason}`,
    ),
  ];
  const reopened: DesktopProject[] = [];
  for (const root of remembered.roots) {
    const result = yield* Effect.result(openFolder(root));
    if (Result.isSuccess(result)) reopened.push(result.success);
    else unopenedProjects.push(`${root}: ${toErrorMessage(result.failure)}`);
  }
  const active = reopened.at(-1) ?? fallback;
  const restored = yield* records.restore(
    stored,
    {
      remembered: remembered.kept,
      recent: Arr.difference(recent.kept, [...remembered.kept, botRoot]),
    },
    active.roots.workspace,
  );
  let state: DesktopProjectsState = {
    open: reopened,
    active,
    recent: restored.recent,
  };
  const observers = new Set<ProjectObserver>();
  const byRoot = (root: string) =>
    state.open.find((project) => project.roots.workspace === root);

  // The selection lane owns the state and the lifetimes it changes. A
  // second reader of "what's open now" could miss a close followed by an
  // open of the same folder while it was binding a different one.
  const publish = Effect.fnUntraced(function* (
    next: DesktopProjectsState,
    change?: { opened: DesktopProject } | { closed: DesktopProject },
  ) {
    const previous = state;
    state = next;
    for (const observer of observers) {
      if (change) {
        if ('opened' in change) yield* observer.bind(change.opened);
        else yield* observer.release(change.closed);
      }
      yield* observer.show(next, previous);
    }
  }, Effect.uninterruptible);
  const activate = Effect.fn('activate')(function* (root: string | undefined) {
    const active = (root === undefined ? undefined : byRoot(root)) ?? fallback;
    if (active === state.active) return;
    if (active.roots.workspace !== undefined)
      yield* records.activate(active.roots.workspace);
    yield* publish({ ...state, active });
  }, selectionLane.withPermit);
  const registry: DesktopProjectRegistry = {
    get state() {
      return state;
    },
    fallback,
    botRoot,
    slack: createBotSlack(yield* PubSub.sliding<void>(1)),
    remembered: Effect.map(records.read, ({ remembered }) => remembered),
    withSelection: selectionLane.withPermit,
    observe: (observer) =>
      Effect.acquireRelease(
        selectionLane.withPermit(
          Effect.gen(function* () {
            for (const project of [fallback, ...state.open])
              yield* observer.bind(project);
            yield* observer.show(state);
            observers.add(observer);
          }),
        ),
        () =>
          selectionLane.withPermit(
            Effect.suspend(() => {
              observers.delete(observer);
              return Effect.forEach(
                [fallback, ...state.open].toReversed(),
                observer.release,
                { discard: true },
              );
            }),
          ),
        { interruptible: true },
      ),
    open(rootInput) {
      const root = canonicalizeWorkspaceRoot(rootInput);
      return Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const existing = byRoot(root);
          if (existing) return existing;
          if (root === botRoot) {
            const fs = yield* FileSystem.FileSystem;
            yield* fs.makeDirectory(root, { recursive: true, mode: 0o700 });
          }
          const project = yield* restore(openFolder(root));
          // The wait can be cancelled: the lane's holder may be closing the
          // page this request came from, and waits for it to end.
          const { recent } = yield* restore(selectionLane.takeScoped(1)).pipe(
            Effect.andThen(records.remember(root)),
            Effect.onError(() => project.dispose()),
          );
          yield* publish(
            { ...state, open: [...state.open, project], recent },
            { opened: project },
          );
          return project;
        }).pipe(Effect.scoped),
      ).pipe(withPerKeyLane(lanes, root));
    },
    activate,
    show: (root) =>
      Effect.flatMap(registry.open(root), (project) =>
        activate(project.roots.workspace),
      ),
    close(root, mayClose) {
      return Effect.gen(function* () {
        const project = byRoot(root);
        if (!project) return;
        // Asked after both waits. The user can still edit a file while
        // another project's selection changes.
        if (!(yield* mayClose(project))) return;
        // A failed persistence operation leaves the project with the host;
        // the session's own close, run by the project's scope, stops its
        // runs.
        yield* Effect.uninterruptible(
          Effect.gen(function* () {
            const open = state.open.filter(
              (candidate) => candidate !== project,
            );
            const wasActive = state.active === project;
            const { recent, remembered } = yield* records.forget(
              root,
              wasActive
                ? open.flatMap(({ roots }) => roots.workspace ?? [])
                : [],
              root === botRoot,
            );
            const active = wasActive
              ? (open.find((p) => p.roots.workspace === remembered.at(-1)) ??
                fallback)
              : state.active;
            yield* publish({ open, active, recent }, { closed: project }).pipe(
              Effect.ensuring(project.dispose()),
            );
          }),
        );
      }).pipe(selectionLane.withPermit, withPerKeyLane(lanes, root));
    },
    clearRecent: () =>
      records.clearRecent.pipe(
        Effect.flatMap(({ recent }) => publish({ ...state, recent })),
        selectionLane.withPermit,
      ),
    dispose: () =>
      Effect.suspend(() =>
        state.open
          .toReversed()
          .reduce(
            (cleanup, project) =>
              cleanup.pipe(Effect.ensuring(project.dispose())),
            Effect.void,
          ),
      ).pipe(
        Effect.ensuring(fallback.dispose()),
        Effect.ensuring(
          Effect.sync(() => {
            state = { ...state, open: [], active: fallback };
          }),
        ),
      ),
  };
  return { registry, unopenedProjects };
});
