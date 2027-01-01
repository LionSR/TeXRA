// Only the main process touches the installer, and only after a matching
// release is found. Keep the updater and its network session off startup.
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

import { Deferred, Effect } from 'effect';
import { app, autoUpdater as nativeUpdater } from 'electron';

import { isPathWithin } from '@texra-ai/worldline/node';
import {
  fromHost,
  fromHostSync,
  hostFailed,
} from '@texra/controllers/session/hostCallFailure';
import type { HostFailed } from '@texra/hosts/uiHosts';
import {
  matchesDesktopRelease,
  type DesktopInstaller,
  type DesktopRelease,
} from './desktopUpdateChecker.js';

const prepare = Effect.fn('desktop.prepareUpdate')(function* (
  release: DesktopRelease,
  url: string,
  onProgress: (percent: number) => void,
) {
  // The split esbuild chunk exports this CommonJS module as its default.
  const autoUpdater = yield* fromHost('load updater', () =>
    import('electron-updater').then(
      ({ default: updater }) => updater.autoUpdater,
    ),
  );
  yield* fromHostSync('configure updater', () => {
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowDowngrade = false;
    autoUpdater.disableWebInstaller = true;
    autoUpdater.setFeedURL({
      provider: 'generic',
      url,
      channel: 'latest',
      useMultipleRangeRequest: false,
    });
  });
  const checkAndPrepareDownload = Effect.gen(function* () {
    const result = yield* fromHost('check update manifest', () =>
      autoUpdater.checkForUpdates(),
    );
    if (
      !result?.isUpdateAvailable ||
      !matchesDesktopRelease(result.updateInfo, release)
    )
      return yield* hostFailed(
        'check update manifest',
        'The update does not match the published TeXRA installer.',
      );

    let lastPercent = -1;
    const progress = ({ percent }: { percent: number }) => {
      // Limit sidebar redraws and screen-reader announcements.
      const next = Math.min(100, Math.floor(percent / 5) * 5);
      if (next > lastPercent) {
        lastPercent = next;
        onProgress(next);
      }
    };
    const download = fromHost('download update', () => {
      autoUpdater.on('download-progress', progress);
      return autoUpdater.downloadUpdate(result.cancellationToken);
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          autoUpdater.off('download-progress', progress);
        }),
      ),
      Effect.onInterrupt(() =>
        Effect.sync(() => result.cancellationToken?.cancel()),
      ),
    );
    return { download, progress };
  });

  if (process.platform === 'darwin') {
    // electron-updater finishes when it has served the ZIP. Squirrel still
    // needs to unpack it and verify the signature. Listen before checking:
    // a cached download can already be in the hands of the native updater.
    const staged = yield* Deferred.make<void, HostFailed>();
    const ready = () => Deferred.doneUnsafe(staged, Effect.void);
    const failed = (error: Error) =>
      Deferred.doneUnsafe(
        staged,
        Effect.fail(hostFailed('prepare update', error)),
      );
    yield* Effect.acquireUseRelease(
      Effect.sync(() => {
        nativeUpdater.once('update-downloaded', ready);
        nativeUpdater.once('error', failed);
      }),
      () =>
        checkAndPrepareDownload.pipe(
          Effect.flatMap(({ download, progress }) =>
            download.pipe(
              // A cached ZIP has no network progress events.
              Effect.andThen(Effect.sync(() => progress({ percent: 100 }))),
              Effect.andThen(
                Deferred.await(staged).pipe(Effect.timeout('3 minutes')),
              ),
            ),
          ),
        ),
      () =>
        Effect.sync(() => {
          nativeUpdater.off('update-downloaded', ready);
          nativeUpdater.off('error', failed);
        }),
    );
  } else {
    const { download } = yield* checkAndPrepareDownload;
    yield* download;
  }

  // An explicit restart reaches here only after the ordinary quit has
  // closed the window and released the services. A rejected handoff must
  // still finish that quit, since there is no running UI to return to.
  return () => {
    autoUpdater.once('error', () => app.quit());
    autoUpdater.quitAndInstall(true, true);
  };
});

/** The signed macOS and Windows builds carry their update configuration
 *  inside the app. The Linux package manager owns a .deb installation. */
export function desktopInstaller(): DesktopInstaller {
  const packagedFeed = existsSync(
    join(process.resourcesPath, 'app-update.yml'),
  );
  if (process.platform === 'darwin') {
    return {
      suffix: 'mac-universal.zip',
      ...(packagedFeed && !process.mas && { feed: 'latest-mac.yml', prepare }),
    };
  }
  if (process.platform === 'win32') {
    return {
      suffix: 'win-x64.exe',
      ...(packagedFeed &&
        !process.windowsStore && { feed: 'latest.yml', prepare }),
    };
  }
  const { APPIMAGE, APPDIR } = process.env;
  if (
    process.platform === 'linux' &&
    APPIMAGE &&
    isAbsolute(APPIMAGE) &&
    APPDIR &&
    isAbsolute(APPDIR) &&
    isPathWithin(APPDIR, process.resourcesPath) &&
    !existsSync(join(process.resourcesPath, 'package-type'))
  ) {
    return {
      suffix: 'linux-x86_64.AppImage',
      ...(packagedFeed && { feed: 'latest-linux.yml', prepare }),
    };
  }
  return { suffix: 'linux-amd64.deb' };
}
