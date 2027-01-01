import { realpathSync } from 'node:fs';
import { basename } from 'node:path';

import {
  dismissOnboarding,
  expect,
  pushToRenderer,
  resizeWindow,
  setSettingsTab,
  test,
} from './electronApp.js';

test('application menu releases a closed window and binds once to its replacement', async ({
  launch,
}) => {
  test.skip(
    process.platform !== 'darwin',
    'The application menu outlives the last window only on macOS.',
  );
  const launched = await launch();

  const windowAId = await launched.app.evaluate(({ BrowserWindow, Menu }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) throw new Error('Window A was not created');
    const menu = Menu.getApplicationMenu();
    if (!menu) throw new Error('Window A application menu was not installed');
    return window.id;
  });

  const windowA = await launched.app.browserWindow(launched.page);
  await windowA.evaluate((window) => window.close());
  await expect.poll(() => launched.app.windows().length).toBe(0);
  // The renderer goes before the window's release swaps in the window-less
  // menu, so wait for the main process's own view of the release rather
  // than the page count alone.
  await expect
    .poll(() =>
      launched.app.evaluate(({ BrowserWindow, Menu }) => {
        const items = (Menu.getApplicationMenu()?.items ?? []).flatMap(
          (item) => item.submenu?.items ?? [],
        );
        return (
          BrowserWindow.getAllWindows().length === 0 &&
          !items.some((item) => item.label === 'Show Logs')
        );
      }),
    )
    .toBe(true);

  const windowlessProbe = await launched.app.evaluate(
    ({ BrowserWindow, Menu }, closedWindowId) => {
      const menu = Menu.getApplicationMenu();
      const menuItems = (menu?.items ?? []).flatMap(
        (item) => item.submenu?.items ?? [],
      );
      const showLogs = menuItems.find((item) => item.label === 'Show Logs');
      const quit = menuItems.find((item) => item.role === 'quit');
      showLogs?.click(showLogs, BrowserWindow.getFocusedWindow() ?? undefined, {
        triggeredByAccelerator: false,
      });
      return {
        closedWindowStillAttached: BrowserWindow.getAllWindows().some(
          (window) => window.id === closedWindowId,
        ),
        processMenuInstalled: menu != null,
        quitCommandInstalled: quit != null,
        windowCommandInstalled: showLogs != null,
      };
    },
    windowAId,
  );
  expect(windowlessProbe).toEqual({
    closedWindowStillAttached: false,
    processMenuInstalled: true,
    quitCommandInstalled: true,
    windowCommandInstalled: false,
  });

  const windowBPromise = launched.app.waitForEvent('window');
  await launched.app.evaluate(({ app }) => {
    app.emit('activate');
  });
  const windowB = await windowBPromise;
  await dismissOnboarding(windowB);
  const windowBId = await launched.app.evaluate(({ BrowserWindow, Menu }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (!window) throw new Error('Window B was not created');
    const commands = (Menu.getApplicationMenu()?.items ?? [])
      .flatMap((item) => item.submenu?.items ?? [])
      .filter((item) => item.label === 'Show Logs');
    const [showLogs] = commands;
    if (!showLogs || commands.length !== 1)
      throw new Error('Expected one Show Logs command for window B');
    showLogs.click(showLogs, window, { triggeredByAccelerator: false });
    return window.id;
  });
  expect(windowBId).not.toBe(windowAId);
  await expect(windowB.locator('.desktop-log-viewer-header')).toBeVisible();
});

test('a closed project is offered in the empty rail and reopens from it', async ({
  launched,
}) => {
  const { page, app, profile } = launched;
  const { workspaceRoot } = profile;
  await dismissOnboarding(page);
  const name = basename(workspaceRoot);
  // The app stores the folder canonicalized (macOS: /tmp is /private/tmp).
  const root = realpathSync(workspaceRoot);
  const rail = page.getByRole('region', { name: 'Open projects' });

  await page.getByRole('button', { name: `Actions for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Close project' }).click();
  const reopen = rail.getByRole('button', { name, exact: true });
  await expect(reopen).toBeVisible();
  const hint = rail.locator('wa-tooltip[for^="shell-recent-"]');
  await expect(hint).toHaveText(`Reopen ${root}`);
  // The rail offers what File > Open Recent holds.
  const menuRecent = await app.evaluate(({ Menu }) =>
    Menu.getApplicationMenu()
      ?.items.find((item) => item.label === 'File')
      ?.submenu?.items.find((item) => item.label === 'Open Recent')
      ?.submenu?.items.map((item) => item.label),
  );
  expect(menuRecent).toContain(root);
  await page.screenshot({
    path: test.info().outputPath('empty-rail-recent.png'),
  });

  await reopen.click();
  await expect(
    rail.getByRole('button', { name: `Actions for ${name}` }),
  ).toBeVisible();
  // An open project is not offered again (the rail offers recent ones only
  // while no project is open).
  await expect(hint).toHaveCount(0);
});

test('a background update leaves the draft and keyboard focus in the project', async ({
  launched,
}) => {
  const { page } = launched;
  await dismissOnboarding(page);
  await page.locator('#shellNewTask').click();
  const draft = page.locator('session-composer.launch-composer textarea');
  await draft.fill('Compare the two figures');
  // The offscreen app never checks a live release or runs a native installer.
  const report = (state: 'downloading' | 'ready', percent?: number) =>
    pushToRenderer(launched, {
      command: 'desktop:updateStatus',
      status: {
        currentVersion: '1.2.0-preview.9',
        mode: 'auto',
        canInstall: true,
        update: { state, percent, version: '1.2.0-preview.10' },
      },
    });
  await report('downloading', 45);
  await expect(page.getByText('Downloading 45%')).toBeVisible();
  await report('downloading', 100);
  await expect(page.getByText('Preparing…')).toBeVisible();
  await report('ready');
  await expect(
    page.getByRole('button', { name: 'Update ready' }),
  ).toBeVisible();
  await expect(draft).toBeFocused();
  await page.keyboard.type(' again');
  await expect(draft).toHaveValue('Compare the two figures again');
  await page.screenshot({
    path: test.info().outputPath('desktop-update-ready.png'),
  });
  await resizeWindow(launched, 960, 640);
  await page.emulateMedia({ colorScheme: 'dark' });
  await setSettingsTab(launched, 'general');
  const settings = page.locator('wa-dialog.desktop-settings-overlay');
  await settings.getByRole('tab', { name: 'Updates' }).click();
  await expect(
    settings.getByRole('button', { name: 'Restart and Install…' }),
  ).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('desktop-update-settings.png'),
  });
});
