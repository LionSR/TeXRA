import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Schedule,
  Schema,
  Scope,
  SubscriptionRef,
} from 'effect';
import { app, net, protocol, session } from 'electron';

import { Sessions } from '@texra-ai/worldline';
import { withProcessServices } from '@texra-ai/worldline/host';
import { isPathWithin, nodePlatformServices } from '@texra-ai/worldline/node';
import { damagedSettingsNotice } from '@texra/controllers/session/openProjectSession';
import { telemetryNoticeIfDue } from '@texra/telemetry/telemetryNotice';
import { HostDraftRequests } from '@texra/controllers/session/hostDraftRequests';
import { reachBundledService } from '@texra/controllers/server/client';
import { readLoginShellEnvironment } from '@texra/platform/defaults/loginShellEnvironment';
import { followSlack } from './slack/inbox.js';
import { carryPageState } from './carryPageState.js';
import {
  electronAttentionPort,
  followDesktopAttention,
} from './desktopAttention.js';
import {
  openDesktopProjectRegistry,
  type DesktopProject,
  type DesktopProjectRegistry,
} from './desktopProjects.js';
import { SCRIPT_NONCE } from './desktopBrowserWindow.js';
import { desktopInstaller } from './desktopInstaller.js';
import {
  makeDesktopUpdates,
  type DesktopUpdates,
} from './desktopUpdateChecker.js';
import { openDesktopWindow } from './desktopWindow.js';
import { installDesktopBeforeQuitWiring } from './desktopWindowLifecycle.js';
import { createDesktopWindows } from './desktopWindows.js';
import { reportFatalStartupError } from './fatalStartupError.js';
import { DESKTOP_HEADLESS } from './desktopPresentation.js';
import { initializeElectronPlatform } from './platform/index.js';
import { noticeIn } from './desktopDialogs.js';
import { APP_SCHEME, PDF_ORIGIN, pdfOfFrame } from '../shared/appScheme.js';
import { PdfUrlSchema } from '../shared/desktopPdfMessages.js';
import type { DesktopDrainProgress } from '../shared/desktopProjectMessages.js';

if (DESKTOP_HEADLESS && process.platform === 'darwin')
  app.setActivationPolicy('accessory');

// The packaged renderer uses Lit style attributes and bundled font data URLs
// (codicons/KaTeX). Keep script run locked to app files while allowing
// those renderer primitives. A live view's sandboxed frame inherits the policy:
// the nonce is for the scripts written into it, and `blob:` for its workers.
// The development server's page also evaluates its modules and connects back
// to the server.
const contentPolicy = (development: boolean) =>
  [
    "default-src 'self'",
    `script-src 'self'${development ? " 'unsafe-eval'" : ''} 'nonce-${SCRIPT_NONCE}'`,
    "worker-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob:",
    `frame-src 'self' ${PDF_ORIGIN}`,
    `connect-src 'self' data: blob:${development ? ' ws://localhost:* ws://127.0.0.1:* http://localhost:* http://127.0.0.1:*' : ''}`,
  ].join('; ');

// The page and the live views in it, which inherit this too, connect to
// nothing but the page's own origin and the PDFs, which only the page may open
// (`installDesktopNavigationPolicy`). A content policy leaves out WebRTC and
// DNS prefetches, either of which could carry a project's text out. A view
// that tries WebRTC from a frame of its own has its process ended.
const CONNECTIONS = `(response-origin "${PDF_ORIGIN}/*")`;

/** Answers the app's scheme from disk: the built page and its assets, and a
 *  PDF by its frame's URL. Nothing else on disk has a URL the page can load. */
function serveAppScheme(rendererPage: string): void {
  const pages = dirname(rendererPage);
  protocol.handle(APP_SCHEME, ({ url, headers }) => {
    const pdf = pdfOfFrame(url);
    if (pdf !== undefined && Schema.is(PdfUrlSchema)(pdf))
      return net.fetch(pdf, { headers });
    const asset = join(pages, new URL(url).pathname);
    return pdf === undefined && isPathWithin(pages, asset)
      ? net.fetch(pathToFileURL(asset).href)
      : new Response(null, { status: 404 });
  });
}

/**
 * Sets the policies on the app's own responses: its page and assets, which a
 * development run takes from the renderer's dev server, and the PDFs, whose
 * viewer does not mind them. Every other response keeps the headers it came
 * with. The viewer's own pages are among them (`chrome-extension:`, loading
 * `chrome://resources`): they carry their own policy, and under this one
 * their scripts are blocked and the tab stays blank.
 */
function installContentSecurityPolicy(): void {
  const policy = contentPolicy(!app.isPackaged);
  const devServer = process.env.ELECTRON_RENDERER_URL;
  session.defaultSession.webRequest.onHeadersReceived(
    {
      urls: [
        `${APP_SCHEME}://*/*`,
        ...(devServer ? [`${new URL(devServer).origin}/*`] : []),
      ],
    },
    (details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [policy],
          'Connection-Allowlist': [CONNECTIONS],
        },
      });
    },
  );
}

/**
 * The desktop entry: one program from Electron's `whenReady` to the wired
 * window. Its fatal report is the one handler, and it runs on the default
 * runner because it is what builds the process runtime. `mainDir` is the
 * entry module's directory, which `bootstrap.ts` knows and this split chunk
 * does not.
 */
export const startDesktop = (mainDir: string): void => {
  // A startup that fails, or that a quit ends, closes the window it had
  // opened. That close must not quit the app: the failure's report does,
  // after it has been shown, and a quit is already under way.
  let startupAbandoned = false;
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !startupAbandoned) app.quit();
  });
  void Effect.runPromise(
    Effect.gen(function* () {
      // A profile can take a while, and the projects wait for it: the shell
      // starts first, while Electron and the runtime do.
      const loginShell = yield* readLoginShellEnvironment.pipe(
        Effect.provide(nodePlatformServices),
        Effect.forkChild({ startImmediately: true }),
      );
      // A rejection is a defect: nothing recovers it, and the fatal report
      // below prints the error Electron raised, not a wrapper around it.
      yield* Effect.promise(() => app.whenReady());
      // Opened by the startup program below; a startup that fails before it
      // runs the shutdown handlers that read it.
      let projects: DesktopProjectRegistry | undefined;
      // The shutdown handlers, the startup program, and every surface they
      // wire run on the process runtime the platform builds.
      const { runtime, processScope, initialize, dataRoot, layout } =
        yield* initializeElectronPlatform(mainDir, Fiber.join(loginShell));
      // The process's shutdown is this scope's close. Its finalizers run in
      // the reverse of their registration: the window releases everything it
      // held including any recording, every session closes (its runs stopped
      // and finished, its artifacts flushed), every project is released (or,
      // before the registry opened, the fallback project's scope), and the
      // runtime goes last. The window's release is registered once the
      // windows exist, after every other step, so it runs first: the sessions
      // never close under a window still tearing down.
      const shutdownScope = Scope.makeUnsafe();
      const shutdown = yield* Effect.cached(
        Scope.close(shutdownScope, Exit.void),
      );
      yield* Scope.addFinalizer(shutdownScope, runtime.disposeEffect);
      yield* Scope.addFinalizer(
        shutdownScope,
        Effect.suspend(
          () => projects?.dispose() ?? Scope.close(processScope, Exit.void),
        ),
      );
      const draftRequests = yield* HostDraftRequests.make;
      yield* Scope.addFinalizer(
        shutdownScope,
        withProcessServices(
          runtime,
          Effect.flatMap(Sessions, (sessions) => sessions.closeAll),
        ),
      );

      // Until the initial window is fully wired, any startup failure (platform
      // init included) runs the shutdown an ordinary application exit does.
      // Once this program completes, the lifecycle owns that cleanup. The
      // original failure is re-raised, not wrapped: the fatal report below
      // prints `error.stack` from the `Cause.squash`'d error.
      const quitAsked = yield* Deferred.make<void>();
      const startupOver = yield* Deferred.make<void>();
      yield* withProcessServices(
        runtime,
        Effect.gen(function* () {
          // The window opens first and loads its page while everything
          // below runs; it shows the projects once the registry is here.
          yield* carryPageState;
          serveAppScheme(layout.rendererPage);
          installContentSecurityPolicy();
          const opened = yield* Deferred.make<{
            projects: DesktopProjectRegistry;
            updates: DesktopUpdates;
          }>();
          const draining =
            yield* SubscriptionRef.make<DesktopDrainProgress>(null);
          const inFront = yield* SubscriptionRef.make<DesktopProject | null>(
            null,
          );
          const windows = createDesktopWindows({
            runtime,
            open: (hooks) =>
              openDesktopWindow(
                {
                  opened: Deferred.await(opened),
                  quit,
                  draining,
                  draftRequests,
                  inFront,
                  preload: layout.preload,
                  runtime,
                },
                hooks,
              ),
          });
          yield* Scope.addFinalizer(shutdownScope, windows.released);
          // This process holds the single-instance lock (`bootstrap.ts`): a
          // second launch focuses the running window and quits itself.
          app.on('second-instance', () => windows.focus());
          // Both are heard from here on, while the projects still open: a
          // window closed in that time is reopened as one closed later is.
          app.on('activate', () => windows.focus());
          // Ask the renderer to close before draining process services. A dirty
          // editor can veto that close and remain fully operational. Once the
          // window really closes, its handler calls app.quit() again and this
          // listener proceeds with the ordinary shutdown chain. Installed
          // before the window opens: a quit while the projects still open
          // ends the startup first, then runs the same shutdown.
          const quit: ReturnType<typeof installDesktopBeforeQuitWiring> =
            installDesktopBeforeQuitWiring({
              app,
              getMainWindow: windows.window,
              shutdown: Deferred.succeed(quitAsked, undefined).pipe(
                Effect.andThen(Deferred.await(startupOver)),
                Effect.andThen(shutdown),
              ),
              continueAfterWindowClose: windows.continueQuitAfterClose,
            });
          // A startup that fails or is quit closes this scope, and the
          // opening window with it, before the shutdown runs.
          const opening = yield* Effect.forkScoped(windows.open);
          // The app is a client of the one background service, so a
          // folder's tasks keep running when it quits and other windows and
          // terminals see them. An app that cannot reach it runs them here,
          // and each folder's window says so (`openProjectSession`). A
          // service that has to start takes about a second, so it is asked
          // for before the login shell and the config are read; it reads
          // its own environment and takes none of this process's.
          const reaching = yield* reachBundledService(
            dataRoot,
            layout.serviceRoot,
            (remainingTasks) =>
              SubscriptionRef.set(draining, { remainingTasks }),
          ).pipe(
            Effect.ensuring(SubscriptionRef.set(draining, null)),
            Scope.provide(processScope),
            Effect.result,
            Effect.forkScoped,
          );
          const platformInit = yield* initialize;
          const { registry, unopenedProjects } =
            yield* openDesktopProjectRegistry({
              service: Fiber.join(reaching),
              dataRoot,
              processRoots: platformInit.processRoots,
              processScope,
              globalConfigStore: platformInit.globalConfigStore,
            });
          projects = registry;

          const updates = yield* makeDesktopUpdates({
            currentVersion: app.getVersion(),
            installer: app.isPackaged ? desktopInstaller() : undefined,
          }).pipe(Scope.provide(processScope));
          yield* Deferred.succeed(opened, { projects: registry, updates });
          yield* Fiber.join(opening);
          // A long-lived app checks again without a new window or launch.
          // The user can also check at any time from the application menu.
          if (app.isPackaged)
            yield* updates.background.pipe(
              Effect.repeat(Schedule.spaced('6 hours')),
              Effect.forkIn(processScope),
            );
          yield* followSlack(registry, windows, (message) =>
            noticeIn(processScope)('warning', message),
          ).pipe(Effect.forkIn(processScope));
          const damaged = yield* damagedSettingsNotice;
          if (damaged) yield* noticeIn(processScope)('warning', damaged);
          // The one-time telemetry notice, shown once the window exists.
          const notice = yield* telemetryNoticeIfDue(
            platformInit.processRoots.config,
          );
          // A sheet on the window, not an app-modal box: an app-modal one on
          // a fresh profile keeps the first window from appearing.
          if (notice) yield* noticeIn(processScope)('info', notice);
          yield* Effect.forEach(
            platformInit.configWarnings,
            (message) => noticeIn(processScope)('warning', message),
            { discard: true },
          );
          // For the process lifetime: the fallback project's scope is the
          // last the shutdown releases.
          yield* followDesktopAttention(
            registry,
            electronAttentionPort(windows.revealRun),
            inFront,
          ).pipe(
            Effect.catchCause((cause) =>
              Effect.logWarning(
                'The dock badge and notifications stopped following the projects',
                cause,
              ),
            ),
            Effect.forkIn(processScope),
          );
          if (unopenedProjects.length > 0) {
            // Forked: startup does not wait on the user dismissing it; the
            // process scope's close ends it with everything else.
            yield* noticeIn(processScope)(
              'warning',
              `Some projects could not be reopened:\n${unopenedProjects.join('\n')}`,
            );
          }
        }).pipe(
          Effect.onError(() =>
            Effect.sync(() => {
              startupAbandoned = true;
            }),
          ),
          Effect.scoped,
        ),
      ).pipe(
        // A quit asked for meanwhile interrupts the startup, which releases
        // what it had opened; the quit's own handler then shuts down.
        Effect.raceFirst(Deferred.await(quitAsked)),
        Effect.onError(() => shutdown),
        Effect.ensuring(Deferred.succeed(startupOver, undefined)),
      );
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => reportFatalStartupError(Cause.squash(cause))),
      ),
    ),
  );
};
