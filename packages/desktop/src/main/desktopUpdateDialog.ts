// Background checks never open a dialog. A menu, the palette or the
// sidebar asks to see the update, and only a native choice can restart.
import { Effect, SubscriptionRef } from 'effect';

import { choose } from './desktopDialogs.js';
import {
  desktopReleasePage,
  type DesktopUpdates,
} from './desktopUpdateChecker.js';
import type { DesktopWindowHost } from './desktopWindowHost.js';

export const showDesktopUpdate = Effect.fn('desktop.showUpdate')(function* (
  host: DesktopWindowHost,
  updates: DesktopUpdates,
  restart: (install: () => void) => void,
) {
  const { window, dialogs, previewHost } = host;
  const {
    currentVersion,
    unavailable,
    update: previous,
  } = yield* SubscriptionRef.get(updates.status);
  if (unavailable) return yield* dialogs.notify('info', unavailable);
  if (previous?.state === 'failed') {
    const choice = yield* choose(window, {
      type: 'warning',
      message: `TeXRA ${previous.version} could not be prepared.`,
      detail:
        'Your current version is unchanged. See View → Show Logs for details.',
      choices: [
        { label: 'Try again', value: 'retry', default: true },
        { label: 'Open downloads', value: 'manual' },
      ],
      close: 'Later',
    });
    if (!choice) return;
    if (choice === 'manual')
      return yield* previewHost.openExternal(
        desktopReleasePage(previous.version),
      );
  }

  const update =
    previous?.state === 'manual' || previous?.state === 'available'
      ? previous
      : yield* updates.check;
  if (update === 'checking')
    return yield* dialogs.notify('info', 'TeXRA is checking for updates.');
  if (update === 'offline')
    return yield* dialogs.notify(
      'warning',
      'TeXRA could not check for updates. Check your connection and try again.',
    );
  if (!update)
    return yield* dialogs.notify(
      'info',
      `TeXRA ${currentVersion} is up to date.`,
    );

  if (update.state === 'ready') {
    const install = updates.restart();
    const now = yield* choose(window, {
      type: 'info',
      message: `TeXRA ${update.version} is ready.`,
      detail:
        'It will install when you quit. Restarting now closes your terminals and stops tasks running outside the background service.',
      choices: [{ label: 'Restart and install', value: true }],
      close: 'Install on quit',
    });
    if (now && install) restart(install);
    return;
  }
  if (update.state === 'downloading')
    return yield* dialogs.notify(
      'info',
      `Downloading TeXRA ${update.version}. You can keep working.`,
    );

  if (update.state === 'available') {
    const install = yield* choose(window, {
      type: 'info',
      message: `TeXRA ${update.version} is available.`,
      detail:
        'Keep working while TeXRA downloads the update. It will install when you quit.',
      choices: [{ label: 'Download update', value: true, default: true }],
      close: 'Later',
    });
    if (install) yield* updates.download(update.version);
    return;
  }

  const download = yield* choose(window, {
    type: 'info',
    message: `TeXRA ${update.version} is available.`,
    detail: 'This update needs a manual install.',
    choices: [{ label: 'Open downloads', value: true, default: true }],
    close: 'Later',
  });
  if (download)
    yield* previewHost.openExternal(desktopReleasePage(update.version));
});
