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

// Scripts run from the app's files only. The renderer uses Lit style attributes
// and font data URLs. A live view's sandboxed frame inherits the policy: the
// nonce is for the scripts written into it, and `blob:` for its workers.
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

/** Sets the policies on the app's own responses. Every other keeps its own,
 *  the PDF viewer's pages (`chrome-extension:`) among them: under this one
 *  their scripts are blocked and the tab stays blank. */
function installContentSecurityPolicy(): void {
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
          'Content-Security-Policy': [contentPolicy(!app.isPackaged)],
          'Connection-Allowlist': [CONNECTIONS],
        },
      });
    },
  );
}

/** The desktop entry: one program from Electron's `whenReady` to the wired
 *  window. `mainDir` is the entry module's directory, which `bootstrap.ts`
 *  knows and this split chunk does not. */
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
      // Unset while the startup program below has not opened it.
      let projects: DesktopProjectRegistry | undefined;
      const { runtime, processScope, initialize, dataRoot, layout } =
        yield* initializeElectronPlatform(mainDir, Fiber.join(loginShell));
      // The process's shutdown is this scope's close. Its finalizers run in
      // the reverse of their registration: the window releases what it held,
      // every session closes (its runs stopped and finished), every project is
      // released, and the runtime goes last.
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

      // A failure until the window is wired runs the shutdown an ordinary exit
      // does.
      const quitAsked = yield* Deferred.make<void>();
      const startupOver = yield* Deferred.make<void>();
      yield* withProcessServices(
        runtime,
        Effect.gen(function* () {
          const notice = noticeIn(processScope);
          const warn = (message: string) => notice('warning', message);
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
          // A second launch focuses the running window and quits itself
          // (`bootstrap.ts`).
          app.on('second-instance', () => windows.focus());
          app.on('activate', () => windows.focus());
          // A quit closes the window first, which an editor with unsaved
          // changes can refuse. One while the projects still open ends the
          // startup, then runs the same shutdown.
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
          const opening = yield* Effect.forkScoped(windows.open);
          // A folder's tasks run in the background service, so they outlive
          // the app; one that cannot reach it runs them here. A service that
          // has to start takes about a second, so it is asked for before the
          // login shell and the config are read.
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
          yield* followSlack(registry, windows, warn).pipe(
            Effect.forkIn(processScope),
          );
          const damaged = yield* damagedSettingsNotice;
          if (damaged) yield* warn(damaged);
          const telemetry = yield* telemetryNoticeIfDue(
            platformInit.processRoots.config,
          );
          if (telemetry) yield* notice('info', telemetry);
          yield* Effect.forEach(platformInit.configWarnings, warn, {
            discard: true,
          });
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
          if (unopenedProjects.length > 0)
            yield* warn(
              `Some projects could not be reopened:\n${unopenedProjects.join('\n')}`,
            );
        }).pipe(
          Effect.onError(() =>
            Effect.sync(() => {
              startupAbandoned = true;
            }),
          ),
          Effect.scoped,
        ),
      ).pipe(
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
