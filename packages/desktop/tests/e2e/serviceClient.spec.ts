import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  dismissOnboarding,
  expect,
  showLauncher,
  test,
} from './electronApp.js';

test.skip(process.platform === 'win32', 'no service runs on Windows yet');

// An app that cannot reach the service runs a folder's tasks in its own
// process; its window says so, with why. Here the service cannot start: a
// file stands where its run directory goes.
test('a window that never reached the service says its tasks run in this window only', async ({
  profile,
  launch,
}) => {
  const run = join(profile.dataRoot, 'run');
  mkdirSync(profile.dataRoot, { recursive: true });
  writeFileSync(run, '');
  try {
    const launched = await launch({}, { reachesService: false });
    await dismissOnboarding(launched.page);
    await showLauncher(launched);
    const banner = launched.page.locator('progress-app #serviceLocalBanner');
    await expect(banner).toContainText('in this window only');
    await expect(banner).toContainText('could not be started');
    await banner.screenshot({
      path: test.info().outputPath('service-local-banner.png'),
    });
  } finally {
    // The profile's teardown looks for services in the run directory.
    rmSync(run);
  }
});
