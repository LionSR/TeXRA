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
 * ChatGPT account stored on this machine, mark the one in use, and switch
 * to another. The records are written before launch as the sign-ins would
 * have left them; listing and switching ask nothing of OpenAI.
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
  const secrets = seedAccounts(profile.dataRoot);
  const launched = await launch();
  await dismissOnboarding(launched.page);
  await setSettingsTab(launched, 'models');
  const settings = launched.page.locator('wa-dialog.desktop-settings-overlay');
  const chatgpt = settings.getByRole('region', {
    name: 'ChatGPT subscription',
  });
  const row = (email: string) =>
    chatgpt.locator('.settings-row').filter({ hasText: email });

  // With an account in use the plan pays; the one switch asks for the key.
  await expect(
    chatgpt.getByRole('switch', { name: 'Use an API key instead' }),
  ).not.toBeChecked();
  await expect(row('alice@example.com')).toContainText('In use');
  await expect(row('bob@example.com')).toBeVisible();
  await expect(row('carol@example.com')).toContainText('Signed out');
  await expect(
    row('carol@example.com').getByRole('button', {
      name: 'Sign in to carol@example.com again',
    }),
  ).toBeVisible();

  await row('bob@example.com')
    .getByRole('button', { name: 'Use bob@example.com' })
    .click();

  await expect(row('bob@example.com')).toContainText('In use');
  await expect(row('alice@example.com')).not.toContainText('In use');
  expect(readFileSync(join(secrets, 'auth.chatgpt.active'), 'utf8')).toBe(
    'bbbb',
  );
  await launched.page.screenshot({
    path: test.info().outputPath('subscription-accounts.png'),
    animations: 'disabled',
  });
});
