import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  chooseDesktopTheme,
  closeTexraApp,
  dismissOnboarding,
  expect,
  openDesktopAppearance,
  test,
} from './electronApp.js';

test('desktop renderer boots past unreadable saved renderer state', async ({
  launch,
}) => {
  // Two cold launches of one profile: each alone can take most of the
  // default budget.
  test.setTimeout(150_000);
  // Seed the renderer's own `localStorage` through a first launch of the
  // same profile: the shell's collapsed-rail key is read at module load.
  const first = await launch();
  await first.page.evaluate(() => {
    window.localStorage.setItem('shell', '{not json');
  });
  await closeTexraApp(first);

  // `launchTexraApp` waits for the renderer's ready marker and a visible
  // window, so a blank window fails the relaunch itself.
  const { page } = await launch();
  await expect(page.locator('.shell-frame')).toBeVisible();
  // The artifact: the booted window over the corrupt entry.
  await page.screenshot({
    path: test.info().outputPath('corrupt-renderer-state.png'),
  });
});

// Goes with `carryPageState.ts`.
test("an earlier preview's draft and theme come along to the app's own scheme", async ({
  launch,
  profile,
}) => {
  test.setTimeout(150_000);
  const draft = 'An unsent question about the bound';
  const earlierPage = join(profile.home, 'earlier.html');
  writeFileSync(earlierPage, '');
  const first = await launch();
  await dismissOnboarding(first.page);
  await chooseDesktopTheme(first.page, 'dark');
  await first.page.locator('session-composer #composer-text').fill(draft);
  const saved = () =>
    first.page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  await expect.poll(saved).toContain(draft);
  const entries = await saved();
  // Leave the profile as such a preview did: the state under `file://` alone.
  await first.page.goto('about:blank');
  await first.app.evaluate(
    async ({ session, WebContentsView }, { page, state }) => {
      const view = new WebContentsView();
      await view.webContents.loadFile(page);
      await view.webContents.executeJavaScript(
        `for (const [key, value] of ${state}) localStorage.setItem(key, value)`,
      );
      view.webContents.close();
      await session.defaultSession.clearStorageData({
        origin: 'texra://app',
        storages: ['localstorage'],
      });
      session.defaultSession.flushStorageData();
    },
    { page: earlierPage, state: entries },
  );
  await closeTexraApp(first);
  rmSync(join(profile.home, 'electron-profile', 'page-state-carried'));

  const { page } = await launch();
  await expect(page.locator('session-composer #composer-text')).toHaveValue(
    draft,
  );
  await expect(await openDesktopAppearance(page)).toHaveJSProperty(
    'value',
    'dark',
  );
  await page.screenshot({ path: test.info().outputPath('carried-state.png') });
});
