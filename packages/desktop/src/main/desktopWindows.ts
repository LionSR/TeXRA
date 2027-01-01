import { Effect, Exit, FiberSet, Scope, Semaphore } from 'effect';
import type { BrowserWindow, Event } from 'electron';

import { withLogChannel } from '@texra-ai/worldline/plugins';
import { DESKTOP_HEADLESS } from './desktopPresentation.js';
import { isFatalDesktopShutdownRequested } from './fatalStartupError.js';
import type { ProcessRuntime, ProcessServices } from '@texra-ai/worldline/host';
import type { RunId } from '@texra-ai/worldline/schemas';

/** Start a program, which handles its own failures, as a fiber of the window.
 *  Every Electron callback of a window forks through it: the window's close
 *  interrupts and awaits the fiber, and after it a callback starts nothing. */
export type DesktopSpawn = (
  program: Effect.Effect<void, never, ProcessServices>,
) => void;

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

interface CurrentWindow extends OpenedDesktopWindow {
  /** Closes the window's scope: run once, a later caller joining the close
   *  in flight. */
  readonly release: Effect.Effect<void>;
}

type WindowState =
  | { readonly _tag: 'closed' }
  | {
      readonly _tag: 'open';
      readonly window: CurrentWindow;
      /** The quit waiting on this window's close. */
      readonly continueQuit: (() => void) | undefined;
    }
  | { readonly _tag: 'closing'; readonly release: Effect.Effect<void> };

export type DesktopWindows = ReturnType<typeof createDesktopWindows>;

/**
 * The process's one window. A window is a scope that its `closed` event
 * closes, awaited: a quit, a reopen and the process shutdown all wait for that
 * release, so two windows' resources never overlap and no service stops under
 * a window still tearing down.
 */
export function createDesktopWindows(options: {
  readonly runtime: ProcessRuntime;
  /** Builds the window into the scope it runs in. */
  readonly open: (
    hooks: DesktopWindowHooks,
  ) => Effect.Effect<OpenedDesktopWindow, never, Scope.Scope | ProcessServices>;
}) {
  const { runtime } = options;
  // The reopens in flight. The shutdown closes this scope (`released`):
  // a window still opening releases its scope before the services drain,
  // and a reopen asked for afterwards never starts.
  const reopensScope = Scope.makeUnsafe();
  const reopens = runtime.runSync(
    FiberSet.make<void>().pipe(Scope.provide(reopensScope)),
  );
  let state: WindowState = { _tag: 'closed' };

  const hooks: DesktopWindowHooks = {
    cancelPendingQuit: () => {
      if (state._tag === 'open') state = { ...state, continueQuit: undefined };
    },
  };

  const onClosed = (closed: CurrentWindow) => {
    if (state._tag !== 'open') return;
    const resume = state.continueQuit;
    // Set before the close starts, so a reopen asked for meanwhile waits for
    // it even when every finalizer runs synchronously.
    const closing: WindowState = { _tag: 'closing', release: closed.release };
    state = closing;
    runtime.runFork(
      closed.release.pipe(
        // Resume the quit once Electron has finished closing the window. It
        // abandons a quit requested from inside `closed`, which on macOS
        // leaves the process running.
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

  const reopen = (then: (() => void) | undefined) => {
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

  /** Show the window, or reopen it once the closed one has released. */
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
    window: (): BrowserWindow | null => current()?.window ?? null,
    focus,
    /** Show the window and select the project's run. */
    revealRun: (key: string, runId: RunId) =>
      focus(() => current()?.reveal(key, runId)),
    /** Keep the window's projects available to a background client until the
     *  caller's scope closes. On macOS, where the app outlives its window,
     *  closing it then only hides it. */
    keepAttached: Effect.gen(function* () {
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
    /** Open the window unless one is open. It waits for the projects to open,
     *  so it always runs as a fiber. */
    open,
    /** Run `resume` once the window has closed and released. */
    continueQuitAfterClose: (resume: () => void) => {
      if (state._tag === 'open') state = { ...state, continueQuit: resume };
    },
    /** The shutdown: interrupt a reopen in flight and reject later ones, then
     *  wait for the window to release everything it held. */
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
