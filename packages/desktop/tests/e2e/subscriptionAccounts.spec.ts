import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  dismissOnboarding,
  expect,
  setSettingsTab,
  test,
} from './electronApp.js';

/**
 * Several accounts of one subscription: the Models settings list every
 * ChatGPT account stored on this machine, mark the one in use and the one
 * that needs a sign-in, and switch to another. The records are written
 * before launch as the sign-ins would have left them; listing and switching
 * ask nothing of OpenAI.
 */

/** Two signed-in accounts and one signed out, keyed as the coordinator
 *  keys them; Alice's is in use. */
function seedAccounts(dataRoot: string): string {
  const secrets = join(dataRoot, 'secrets');
  mkdirSync(secrets, { recursive: true });
  const farFuture = Date.UTC(2100, 0, 1);
  const session = (name: string, workspace: string) =>
    JSON.stringify({
      accessToken: `access-${name}`,
      refreshToken: `refresh-${name}`,
      expiresAtMs: farFuture,
      accountId: workspace,
      email: `${name}@example.com`,
      clientId: `oaiapp_${name}`,
    });
  writeFileSync(
    join(secrets, 'auth.chatgpt.account.aaaa'),
    session('alice', 'ws-a'),
  );
  writeFileSync(
    join(secrets, 'auth.chatgpt.account.bbbb'),
    session('bob', 'ws-b'),
  );
  writeFileSync(
    join(secrets, 'auth.chatgpt.account.cccc'),
    JSON.stringify({
      signedOut: true,
      email: 'carol@example.com',
      clientId: 'oaiapp_carol',
    }),
  );
  writeFileSync(join(secrets, 'auth.chatgpt.active'), 'aaaa');
  return secrets;
}

test('lists every ChatGPT account and switches the one in use', async ({
  profile,
  launch,
}) => {
  // These synthetic accounts can be listed and switched locally. Keep
  // model discovery from sending their tokens to the account catalog.
  const global = join(profile.dataRoot, 'v1', 'global-storage');
  mkdirSync(global, { recursive: true });
  writeFileSync(
    join(global, 'config.json'),
    JSON.stringify({ 'texra.chatgptCodex.preferSubscription': false }),
  );
  const secrets = seedAccounts(profile.dataRoot);
  const launched = await launch();
  await dismissOnboarding(launched.page);
  await setSettingsTab(launched, 'models');
  const settings = launched.page.locator('wa-dialog.desktop-settings-overlay');
  const chatgpt = settings.getByRole('region', {
    name: 'ChatGPT',
  });
  const row = (email: string) =>
    chatgpt.locator('.settings-row').filter({ hasText: email });

  await expect(row('alice@example.com')).toContainText('In use');
  await expect(row('bob@example.com')).toBeVisible();
  await expect(
    row('carol@example.com').getByRole('button', {
      name: 'Sign in to carol@example.com again',
    }),
  ).toBeVisible();
  // Signing out and removing are behind each account's menu.
  await row('carol@example.com')
    .getByRole('button', { name: 'More actions for carol@example.com' })
    .click();
  await expect(chatgpt.getByRole('menuitem', { name: 'Remove' })).toBeVisible();
  await launched.page.keyboard.press('Escape');

  await row('bob@example.com')
    .getByRole('button', { name: 'Use bob@example.com' })
    .click();

  await expect(row('bob@example.com')).toContainText('In use');
  await expect(row('alice@example.com')).not.toContainText('In use');
  expect(readFileSync(join(secrets, 'auth.chatgpt.active'), 'utf8')).toBe(
    'bbbb',
  );

  // Switching accounts preserves the explicit choice to bill the API key.
  const routeSwitch = chatgpt.getByRole('switch', {
    name: 'Use an API key instead',
  });
  await routeSwitch.scrollIntoViewIfNeeded();
  await expect(routeSwitch).toBeChecked();
  await launched.page.screenshot({
    path: test.info().outputPath('subscription-accounts-switch.png'),
    animations: 'disabled',
  });
});
