import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  chooseDesktopTheme,
  closeTexraApp,
  dismissOnboarding,
  expect,
  openDesktopAppearance,
  setSettingsTab,
  test,
} from './electronApp.js';
import { buildCli, cli } from './serviceFixture.js';

test('desktop main bundle completes its startup state write', async ({
  launched,
}) => {
  // Source of truth: initializeElectronPlatform() opens this profile's
  // state store in packages/desktop/src/main/platform/index.ts and seeds
  // the first-install defaults through it before the window exists.
  const databasePath = join(
    launched.profile.dataRoot,
    'v1',
    'global-storage',
    'texra.db',
  );
  expect(existsSync(databasePath)).toBe(true);
  const database = new DatabaseSync(databasePath);
  try {
    const row = database
      .prepare(
        "SELECT COUNT(*) AS written FROM current_value WHERE family = 'app-state'",
      )
      .get() as { written: number } | undefined;
    expect(Number(row?.written ?? 0)).toBeGreaterThan(0);
  } finally {
    database.close();
  }
});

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

test('open model settings and composer follow CLI model selection', async ({
  launched,
}) => {
  test.setTimeout(120_000);
  const { page, profile } = launched;
  const binary = join(profile.home, 'bin', 'texra.js');
  buildCli(binary);
  await dismissOnboarding(page);
  await setSettingsTab(launched, 'models');
  const settings = page.locator('wa-dialog.desktop-settings-overlay');
  await settings.locator('[data-section="models"]').click();

  // The modal leaves the project's composer mounted behind it. Its current
  // model stays in the picker even if switched off, so choose a different one.
  const choices = page.locator(
    'session-composer model-picker [role="listbox"]',
  );
  const selected = await choices
    .locator('[aria-selected="true"] .choice-name')
    .innerText();
  const list = settings.locator('model-selection-list');
  const groups = list.getByRole('button', {
    name: /\b[1-9]\d* of \d+ enabled\b/,
  });
  const candidate = list
    .locator('wa-switch:state(checked):not([disabled])')
    .filter({
      hasNot: page.getByText(selected, { exact: true }),
    })
    .first();
  await expect(groups.first()).toBeVisible();
  for (const group of await groups.all()) {
    await group.click();
    if (await candidate.count()) break;
  }
  const label = await candidate.locator('.model-name').innerText();
  const shortName = await candidate.locator('.model-shortname').innerText();
  const model = shortName.slice(1, -1);
  const toggle = list.locator('wa-switch').filter({ hasText: shortName });
  const choice = choices.getByText(label, { exact: true });
  await expect(toggle).toHaveJSProperty('checked', true);
  await expect(choice).toHaveCount(1);

  cli(binary, profile.home, ['models', 'disable', model]);
  await expect.soft(toggle).toHaveJSProperty('checked', false);
  await expect.soft(choice).toHaveCount(0);
  await toggle.screenshot({
    path: test.info().outputPath('cli-model-disabled.png'),
  });
  cli(binary, profile.home, ['models', 'enable', model]);
  await expect(toggle).toHaveJSProperty('checked', true);
  await expect(choice).toHaveCount(1);

  // A switch a person used still follows the terminal.
  await toggle.click();
  await expect(choice).toHaveCount(0);
  cli(binary, profile.home, ['models', 'enable', model]);
  await expect(choice).toHaveCount(1);
  await expect(toggle).toHaveJSProperty('checked', true);
});

test('Astra switches between persistent reasoning and a fixed effort in the composer', async ({
  launch,
}) => {
  const { page } = await launch({ OPENAI_API_KEY: 'sk-synthetic-test-key' });
  await dismissOnboarding(page);
  const picker = page.locator('session-composer model-picker');
  const chip = picker.locator('#composer-model');
  await chip.click();
  const persistent = picker.getByRole('button', { name: 'Persistent (24h)' });
  await expect(persistent).toHaveCount(0);
  const astra = picker.getByRole('option', { name: 'GPT-6.3 Astra' });
  await expect(astra.locator('.choice-maker')).toHaveAttribute(
    'name',
    'brand-openai',
  );
  await expect(
    astra.locator('.choice-maker + .choice-text .choice-name'),
  ).toHaveText('GPT-6.3 Astra');
  await astra.click();
  await expect(chip).toContainText('GPT-6.3 Astra');
  await expect(picker.locator('[role=listbox]')).toBeHidden();
  await chip.click();
  await persistent.click();
  await expect(persistent).toHaveAttribute('aria-pressed', 'true');
  await expect(chip).toContainText('Persistent (24h)');
  await page.screenshot({
    path: test.info().outputPath('persistent-reasoning.png'),
  });
  await picker.getByRole('button', { name: 'High', exact: true }).click();
  await expect(chip).toContainText('High');
  await expect(chip).not.toContainText('Persistent');
});
