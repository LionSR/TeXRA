import {
  Effect,
  Exit,
  FiberSet,
  Scope,
  Semaphore,
  type ManagedRuntime,
} from 'effect';
import { Menu, type BrowserWindow, type Event } from 'electron';

import { workspaceEnvironmentLayer } from '@texra-ai/worldline/host';
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { DESKTOP_HEADLESS } from './desktopPresentation.js';
import { isFatalDesktopShutdownRequested } from './fatalStartupError.js';
import type { ProcessRuntime, ProcessServices } from '@texra-ai/worldline/host';
import type { RunId } from '@texra-ai/worldline/schemas';

/**
 * Run a program on the process runtime as a fiber of the window's scope: it
 * is interrupted, and awaited, when the window closes, and a callback that
 * fires after the close never starts one. Every Electron callback of a window
 * forks through this, never through a bare `runtime.runFork`.
 */
export type DesktopSpawn<R = ProcessServices> = (
  program: Effect.Effect<void, never, R>,
  /** `startImmediately` runs the program's first synchronous steps in the
   *  caller's (the environment layer builds synchronously), so a lane it
   *  enters first is claimed in the order the callbacks fired. */
  options?: { readonly startImmediately?: boolean },
) => void;

export function desktopSpawner<R>(
  runtime: ManagedRuntime.ManagedRuntime<R, never>,
  scope: Scope.Scope,
  /** The project a surface serves: its programs (credential status, model
   *  availability) see that project's `.env`, as its runs do. */
  workspace?: string,
): DesktopSpawn<R> {
  const env = workspaceEnvironmentLayer(workspace);
  return (program, options) => {
    runtime.runFork(
      Effect.forkIn(Effect.provide(program, env), scope, options),
    );
  };
}

/** What an opened window hands the process. */
export interface OpenedDesktopWindow {
  readonly window: BrowserWindow;
  /** Show a run of a project in the window; the window assigns it. */
  reveal(key: string, runId: RunId): void;
}

/** What the process lends the window it opens. */
export interface DesktopWindowHooks {
  /** The user kept editing: a quit waiting on this window's close is off. */
  cancelPendingQuit(): void;
}

type WindowState =
  | { readonly _tag: 'closed' }
  | {
      readonly _tag: 'open';
      readonly window: CurrentWindow;
      /** The quit waiting on this window's close; the user's choice to keep
       *  editing calls it off. */
      readonly continueQuit: (() => void) | undefined;
    }
  | { readonly _tag: 'closing'; readonly release: Effect.Effect<void> };

interface CurrentWindow extends OpenedDesktopWindow {
  /** Closes the window's scope: run once, a later caller joining the close
   *  in flight, so the closed event, a reopen and the shutdown all wait on
   *  the same release. */
  readonly release: Effect.Effect<void>;
}

/**
 * The process's one window and the lifetime it is bound to. A window is a
 * scope: opening it builds every resource into that scope, and its `closed`
 * event closes the scope, awaited. A quit, a reopen and the process shutdown
 * all wait for that release, so two windows' resources never overlap and the
 * shutdown never drains services under a window still tearing down.
 */
export interface DesktopWindows {
  /** The open window, if any. */
  window(): BrowserWindow | null;
  /** Show the window, or reopen it once the closed one has released. */
  focus(): void;
  /** Show the window and select the project's run. */
  revealRun(key: string, runId: RunId): void;
  /** Keep the project host available to a background client until its
   * scope closes. Quitting the app still closes the window normally. */
  readonly keepAttached: Effect.Effect<
    void,
    never,
    Scope.Scope | ProcessServices
  >;
  /** Open the window unless one is open. Opening waits (at launch for the
   *  projects to open, and a project of the background service attaches the
   *  window over IPC), so it is always run as a fiber, never synchronously;
   *  opens run one at a time, and one that finds the window open does
   *  nothing. */
  readonly open: Effect.Effect<void, never, ProcessServices>;
  /** Run `continueQuit` once the window has closed and released; the process
   *  shutdown resumes there. */
  continueQuitAfterClose(continueQuit: () => void): void;
  /** The shutdown: interrupt a reopen in flight (its window releases what it
   *  built) and reject later ones, then wait for the open or closing window
   *  to release everything it held. */
  readonly released: Effect.Effect<void>;
}

export function createDesktopWindows(options: {
  readonly runtime: ProcessRuntime;
  /** Builds the window into the scope it runs in. */
  readonly open: (
    hooks: DesktopWindowHooks,
  ) => Effect.Effect<OpenedDesktopWindow, never, Scope.Scope | ProcessServices>;
}): DesktopWindows {
  const { runtime } = options;
  // The reopens in flight. The shutdown closes this scope (`released`):
  // a window still opening releases its scope before the services drain,
  // and a reopen asked for afterwards never starts.
  const reopensScope = Scope.makeUnsafe();
  const reopens = runtime.runSync(
    FiberSet.make<void>().pipe(Scope.provide(reopensScope)),
  );
  /** The one window: none, open (with the quit waiting on its close, if
   *  one asked), or closed and still releasing what it held. */
  let state: WindowState = { _tag: 'closed' };

  const hooks: DesktopWindowHooks = {
    cancelPendingQuit: () => {
      if (state._tag === 'open') state = { ...state, continueQuit: undefined };
    },
  };

  const onClosed = (closed: CurrentWindow) => {
    const isOpen = state._tag === 'open' && state.window === closed;
    const resume =
      state._tag === 'open' && isOpen ? state.continueQuit : undefined;
    if (isOpen && process.platform === 'darwin') {
      Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }]));
    }
    // Set before the close starts, so a reopen asked for meanwhile waits for
    // it even when every finalizer runs synchronously. The window is the
    // only one: an open waits for the last one's release.
    const closing: WindowState = { _tag: 'closing', release: closed.release };
    if (isOpen) state = closing;
    runtime.runFork(
      closed.release.pipe(
        // Resume the quit once the window's resources are released and
        // Electron has finished closing it. A quit requested from inside
        // `closed` lands before the window leaves the window list, so
        // Electron abandons it and emits `window-all-closed` instead of
        // `will-quit`, which on macOS leaves the process running.
        Effect.ensuring(
          Effect.sync(() => {
            if (state === closing) state = { _tag: 'closed' };
            if (resume) setImmediate(resume);
          }),
        ),
      ),
    );
  };

  const openWindow = Effect.gen(function* () {
    const scope = yield* Scope.make();
    const release = yield* Effect.cached(
      Scope.close(scope, Exit.void).pipe(
        Effect.catchCause((cause) =>
          Effect.logError('The desktop window did not release cleanly').pipe(
            Effect.annotateLogs({ data: cause }),
            withLogChannel('desktop'),
          ),
        ),
      ),
    );
    const opened = yield* options.open(hooks).pipe(
      Scope.provide(scope),
      Effect.onError(() => release),
    );
    const window: CurrentWindow = { ...opened, release };
    state = { _tag: 'open', window, continueQuit: undefined };
    // Closed while the open waited: release it now, as `closed` would have.
    if (opened.window.isDestroyed()) onClosed(window);
    else opened.window.once('closed', () => onClosed(window));
  });

  // One open at a time: an open asked for while another is in flight waits
  // for it and then finds the window open.
  const opening = Semaphore.makeUnsafe(1);
  const open = opening.withPermit(
    Effect.suspend(() => {
      switch (state._tag) {
        case 'open':
          return Effect.void;
        case 'closing':
          return Effect.andThen(state.release, openWindow);
        case 'closed':
          return openWindow;
      }
    }),
  );

  const reopen = (then?: () => void) => {
    // An interrupted reopen (the shutdown) neither logs nor runs `then`.
    runtime.runFork(
      FiberSet.run(
        reopens,
        open.pipe(
          // On stderr as well as in the app log: the service-client E2E
          // reads the main process's stderr for this line.
          Effect.catchDefect((defect) =>
            Effect.sync(() =>
              console.error(
                'The desktop window could not be reopened:',
                defect,
              ),
            ),
          ),
          Effect.andThen(Effect.sync(() => then?.())),
        ),
      ),
    );
  };

  const current = () => (state._tag === 'open' ? state.window : undefined);

  const focus = (then?: () => void) => {
    const window = current()?.window;
    if (!window) return reopen(then);
    if (!DESKTOP_HEADLESS) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
    then?.();
  };

  return {
    window: () => current()?.window ?? null,
    focus,
    revealRun: (key, runId) => focus(() => current()?.reveal(key, runId)),
    keepAttached: Effect.gen(function* () {
      // On macOS closing the last window leaves the process running.
      // Hiding it keeps its project bindings and pending prompts alive.
      if (process.platform !== 'darwin') return;
      let host = current();
      while (!host) {
        yield* open;
        host = current();
      }
      const { window } = host;
      const hide = (event: Event) => {
        if (
          state._tag !== 'open' ||
          state.continueQuit ||
          isFatalDesktopShutdownRequested()
        )
          return;
        event.preventDefault();
        window.hide();
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => void window.on('close', hide)),
        () => Effect.sync(() => void window.off('close', hide)),
      );
    }),
    open,
    continueQuitAfterClose: (resume) => {
      if (state._tag === 'open') state = { ...state, continueQuit: resume };
    },
    released: Effect.andThen(
      Scope.close(reopensScope, Exit.void),
      Effect.suspend(() => {
        switch (state._tag) {
          case 'open':
            return state.window.release;
          case 'closing':
            return state.release;
          case 'closed':
            return Effect.void;
        }
      }),
    ),
  };
}
