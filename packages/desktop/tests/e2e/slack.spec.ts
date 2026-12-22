// Third-party imports
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

// Local imports - isolated Electron profile
import {
  dismissOnboarding,
  expect,
  setSettingsTab,
  test,
} from './electronApp.js';

test('Slack offers the same browser link on this Mac and cancels without pairing', async ({
  launched,
}, info) => {
  const { app, page, profile } = launched;
  await dismissOnboarding(page);
  await setSettingsTab(launched, 'slack');
  const connect = page.getByRole('button', { name: 'Connect Slack' });
  await expect(connect).toBeVisible();
  // Stop at the browser boundary. A test must never open the user's real
  // Slack workspace or complete an installation on their behalf.
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (href) => {
      const url = new URL(href);
      if (
        url.origin !== 'https://remote.texra.ai' ||
        url.pathname !== '/functions/v1/slack/install' ||
        !/^[0-9a-f]{64}$/.test(url.searchParams.get('challenge') ?? '') ||
        !/^\d{4,5}$/.test(url.searchParams.get('port') ?? '') ||
        url.hash
      )
        throw new Error('Unexpected Slack authorization link');
    };
  });
  await connect.click();
  const link = page.getByRole('textbox', { name: 'Slack sign-in link' });
  await expect(link).toBeVisible();
  const url = new URL(await link.inputValue());
  expect(url.origin).toBe('https://remote.texra.ai');
  expect(url.pathname).toBe('/functions/v1/slack/install');
  expect(url.searchParams.get('challenge')).toMatch(/^[a-f0-9]{64}$/);
  await expect(
    page.getByRole('button', { name: 'Copy sign-in link' }),
  ).toBeVisible();
  await expect(page.locator('slack-tab')).toContainText('Bot');
  await page.screenshot({ path: info.outputPath('slack-sign-in.png') });
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(link).toBeHidden();
  await expect(
    fetch(`http://127.0.0.1:${url.searchParams.get('port')}/slack/callback`),
  ).rejects.toThrow();
  await expect(connect).toBeVisible();
  const secrets = join(profile.dataRoot, 'secrets');
  expect(
    existsSync(secrets)
      ? readdirSync(secrets).filter((name) => name.startsWith('slack.'))
      : [],
  ).toEqual([]);
  await page.screenshot({ path: info.outputPath('slack-settings.png') });
});
