import { join } from 'node:path';
import type { TestInfo } from '@playwright/test';

import {
  beforeAllWithApp,
  chooseDesktopTheme,
  dismissOnboarding,
  expect,
  firstScreen,
  openDesktopAppearance,
  resizeWindow,
  showLauncher,
  test,
  type LaunchedApp,
} from './electronApp.js';

// Visual review: captures of the startup, launcher, command palette and
// settings surfaces. Their behaviour is asserted in `trajectories.spec.ts`,
// which CI runs; this project runs on request.

const HERE = import.meta.dirname;
const BASELINE_SCREENSHOTS_DIR = join(HERE, '__screenshots__');
const UPDATE_BASELINE_SCREENSHOTS =
  process.env.TEXRA_UPDATE_E2E_SCREENSHOTS === '1';

let launched: LaunchedApp;

function getScreenshotPath(testInfo: TestInfo, fileName: string): string {
  if (UPDATE_BASELINE_SCREENSHOTS) {
    return join(BASELINE_SCREENSHOTS_DIR, fileName);
  }

  return testInfo.outputPath(fileName);
}

beforeAllWithApp((app) => {
  launched = app;
});

// No startup dialog: a fresh profile opens on the conversation, where the
// welcome page stands in for the launcher until setup is started or
// skipped.
test('first-run screenshot', async () => {
  await firstScreen(launched.page);
  expect(
    await launched.page.locator('wa-dialog.desktop-onboarding').count(),
  ).toBe(0);
  for (const theme of ['light', 'dark'] as const) {
    await launched.page.emulateMedia({ colorScheme: theme });
    await expect(launched.page.locator('body')).toHaveClass(
      new RegExp(`vscode-${theme}`),
    );
    await launched.page.evaluate(() => document.fonts.ready);
    await launched.page.screenshot({
      path: getScreenshotPath(
        test.info(),
        theme === 'light' ? 'startup.png' : 'startup-dark.png',
      ),
      animations: 'disabled',
      fullPage: false,
    });
  }
  await dismissOnboarding(launched.page);
});

test('command palette', async () => {
  await showLauncher(launched);
  await expect(launched.page.locator('.shell-conversation')).toBeVisible();
  await launched.page.locator('#shellCommands').click();
  await expect(
    launched.page.locator('.desktop-command-palette'),
  ).toHaveAttribute('open');
  await launched.page.screenshot({
    path: test.info().outputPath('command-palette-dark.png'),
    animations: 'disabled',
  });
  await launched.page.keyboard.press('Escape');
});

test('settings across themes and window sizes', async () => {
  const { page } = launched;
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expect(page.locator('body')).toHaveClass(
      new RegExp(`vscode-${theme}`),
    );
    await page.screenshot({
      path: test.info().outputPath(`launcher-${theme}.png`),
      animations: 'disabled',
    });
    await page.locator('#shellSettings').click();
    const settings = page.locator('wa-dialog.desktop-settings-overlay');
    await expect(settings).toHaveJSProperty('open', true);
    const tabs = settings
      .getByRole('tablist', { name: 'Settings pages' })
      .getByRole('tab');
    for (const tab of await tabs.all()) {
      await tab.click();
      await expect(tab).toHaveAttribute('aria-selected', 'true');
      const name = await tab.getAttribute('data-panel');
      await page.screenshot({
        path: test.info().outputPath(`settings-${name}-${theme}.png`),
        animations: 'disabled',
      });
      if (name === 'agents') {
        // Skills is the page's first section, and a page reopens on the
        // section it was left on, so the later visits need no click back.
        await settings.locator('[data-section="skills"]').click();
        await expect(
          settings.getByRole('textbox', { name: 'Search skills', exact: true }),
        ).toBeVisible();
        await page.screenshot({
          path: test.info().outputPath(`settings-skills-${theme}.png`),
          animations: 'disabled',
        });
      }
      if (name === 'plugins') {
        await settings
          .getByRole('button', { name: 'Multi-Agent Workflow', exact: true })
          .click();
        await expect(
          settings.getByRole('switch', {
            name: 'Available to agents',
            exact: true,
          }),
        ).toBeVisible();
        await page.screenshot({
          path: test.info().outputPath(`settings-plugin-${theme}.png`),
          animations: 'disabled',
        });
      }
    }
    await resizeWindow(launched, 960, 640);
    await expect(settings.getByRole('tabpanel')).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath(`settings-compact-${theme}.png`),
      animations: 'disabled',
    });
    await settings.getByRole('tab', { name: 'Agents', exact: true }).click();
    await expect(settings.locator('skills-tab')).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath(`settings-agents-compact-${theme}.png`),
      animations: 'disabled',
    });
    await settings.getByRole('tab', { name: 'Plugins', exact: true }).click();
    await settings
      .getByRole('button', { name: 'Multi-Agent Workflow', exact: true })
      .click();
    await expect(
      settings.getByRole('switch', {
        name: 'Available to agents',
        exact: true,
      }),
    ).toBeVisible();
    await page.screenshot({
      path: test.info().outputPath(`settings-plugin-compact-${theme}.png`),
      animations: 'disabled',
    });
    await settings
      .getByRole('tab', { name: 'Models', exact: true })
      .first()
      .click();
    await settings.locator('[data-section="subscriptions"]').click();
    const subscription = settings.locator('subscription-section').first();
    // Presentation fixture only: two signed-in accounts, the one in use with
    // its plan usage card, without credentials, provider requests, or changes to account state.
    await subscription.evaluate((element) => {
      const inUse = {
        key: 'a',
        email: 'researcher@example.org',
        signedIn: true,
      };
      Object.assign(element, {
        auth: {
          accounts: [
            { key: 'b', email: 'collaborator@example.org', signedIn: true },
            inUse,
          ],
          active: inUse,
          preferSubscription: true,
        },
        usage: {
          a: {
            plan: 'chatgpt-subscription',
            at: Date.now(),
            windows: [
              {
                name: '5h',
                percentUsed: 42,
                resetAt: Date.now() + 9_000_000,
                windowMinutes: 300,
              },
              {
                name: 'weekly',
                percentUsed: 93,
                resetAt: Date.now() + 400_000_000,
              },
            ],
          },
        },
      });
    });
    await page.screenshot({
      path: test.info().outputPath(`settings-subscription-${theme}.png`),
      animations: 'disabled',
    });
    await settings.locator('.desktop-settings-close').click();
    await expect(settings).toHaveJSProperty('open', false);
    await page.screenshot({
      path: test.info().outputPath(`launcher-compact-${theme}.png`),
      animations: 'disabled',
    });
    await resizeWindow(launched, 1280, 800);
  }
});

test('appearance settings', async () => {
  const { page } = launched;
  for (const theme of ['dark', 'light'] as const) {
    await chooseDesktopTheme(page, theme);
    await openDesktopAppearance(page);
    await page.screenshot({
      path: test.info().outputPath(`appearance-theme-${theme}.png`),
      animations: 'disabled',
    });
    await page.locator('.desktop-settings-close').click();
  }
  await chooseDesktopTheme(page, 'system');
});
