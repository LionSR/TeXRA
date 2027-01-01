import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { SettingsHostState } from '@texra/shared/settingsView/settingsViewMessages';
import type { DesktopPush } from '../../src/shared/desktopOutboundMessages.js';
import {
  dismissOnboarding,
  expect,
  type LaunchedApp,
  pushToRenderer,
  setSettingsTab,
  test,
} from './electronApp.js';

/**
 * Several accounts of one subscription: the Models settings list every
 * ChatGPT account stored on this machine, mark the one in use and the one
 * that needs a sign-in, switch to another, and show under each account what
 * its replies said of its quota. The records are written before launch as
 * the sign-ins would have left them; listing and switching ask nothing of
 * OpenAI.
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

/**
 * Report `usage` as the host would after model replies: every state the host
 * sends the settings view carries it from then on, starting with the last.
 */
async function usageInState({ app, page }: LaunchedApp) {
  const window = await app.browserWindow(page);
  await window.evaluate((win) => {
    const { webContents } = win;
    const send = webContents.send.bind(webContents);
    let shown: unknown;
    let resend = (): void => undefined;
    webContents.send = (channel: string, push: DesktopPush) => {
      if (push.command !== 'desktop:settings' || push.message._tag !== 'Chunk')
        return send(channel, push);
      const { message } = push;
      const state = message.values[0];
      // A chunk of the other stream carries a page name, not the state.
      if (typeof state !== 'object') return send(channel, push);
      resend = () => {
        const values = [
          shown ? { ...state, subscriptionUsage: shown } : state,
        ] as const;
        send(channel, { ...push, message: { ...message, values } });
      };
      resend();
    };
    Object.assign(win, {
      showUsage(usage: unknown) {
        shown = usage;
        resend();
      },
    });
  });
  return {
    show: (usage: SettingsHostState['subscriptionUsage']) =>
      window.evaluate((win, usage) => {
        // cast: the member the call above added to this window.
        (win as unknown as { showUsage(usage: unknown): void }).showUsage(
          usage,
        );
      }, usage),
  };
}

test("lists every ChatGPT account, switches the one in use, and shows each one's usage", async ({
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
  const usage = await usageInState(launched);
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

  // Both accounts start without usage. Let the host send that snapshot
  // before showing what the two accounts' model replies would report.
  await expect(
    settings.locator('subscription-section').first(),
  ).toHaveJSProperty('usage', {});
  const now = Date.now();
  const hour = 3_600_000;
  await usage.show({
    plans: [],
    accounts: {
      chatgpt: {
        aaaa: {
          plan: 'chatgpt-subscription',
          at: now - 2 * hour,
          windows: [
            {
              name: 'primary',
              percentUsed: 83,
              windowMinutes: 300,
              resetAt: now + 3 * hour,
            },
            {
              name: 'secondary',
              percentUsed: 48,
              windowMinutes: 10_080,
              resetAt: now + 62 * hour,
            },
          ],
        },
        bbbb: {
          plan: 'chatgpt-subscription',
          at: now - 60_000,
          windows: [
            {
              name: 'primary',
              percentUsed: 12,
              windowMinutes: 300,
              resetAt: now + 4 * hour,
            },
            {
              name: 'secondary',
              percentUsed: 30,
              windowMinutes: 10_080,
              resetAt: now + 100 * hour,
            },
          ],
        },
      },
      grok: {},
    },
  });
  const account = (email: string) =>
    chatgpt.locator('subscription-account-row').filter({ hasText: email });
  await expect(
    account('alice@example.com').locator('wa-progress-bar'),
  ).toHaveCount(2);
  await expect(account('alice@example.com')).toContainText('83% used');
  await expect(
    account('bob@example.com').locator('wa-progress-bar'),
  ).toHaveCount(2);
  await expect(
    account('carol@example.com').locator('wa-progress-bar'),
  ).toHaveCount(0);
  // No hint from the menu the test opened stays on screen: focus leaves
  // its trigger, and so does the pointer.
  await chatgpt.getByRole('heading', { name: 'ChatGPT' }).click();
  await launched.page.mouse.move(0, 0);
  await launched.page.screenshot({
    path: test.info().outputPath('subscription-accounts.png'),
    animations: 'disabled',
  });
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

test('dictation requires an OpenAI key before accessing the microphone', async ({
  profile,
  launch,
}) => {
  // The missing executable keeps even a regression from opening a microphone.
  const global = join(profile.dataRoot, 'v1', 'global-storage');
  mkdirSync(global, { recursive: true });
  writeFileSync(
    join(global, 'config.json'),
    JSON.stringify({
      'texra.audio.soxPath': join(profile.home, 'missing-sox'),
    }),
  );
  const { page } = await launch({
    OPENAI_API_KEY: '',
    DEEPSEEK_API_KEY: 'synthetic-deepseek-key',
  });
  await dismissOnboarding(page);
  const composer = page.locator('session-composer:visible');
  const draft = composer.locator('textarea:visible').first();
  await draft.fill('Keep this draft');
  const dictate = composer.getByRole('button', { name: 'Dictate' });
  await dictate.click();
  await expect(
    page.getByText(/OpenAI.*API key|API key.*OpenAI/i).first(),
  ).toBeVisible();
  await expect(dictate).toBeVisible();
  await expect(draft).toHaveValue('Keep this draft');
  await page.screenshot({ path: test.info().outputPath('dictation-key.png') });
});

test('Bot reviews long instructions without replacing a pending decision', async ({
  launch,
}) => {
  const launched = await launch({ DEEPSEEK_API_KEY: 'synthetic-key' });
  const { page } = launched;
  await dismissOnboarding(page);
  const project = '/projects/experiments/Atlas';
  const instruction = [
    '请整理实验记录，保留原始数据。',
    ...Array.from(
      { length: 18 },
      (_, i) =>
        'Section ' +
        (i + 1) +
        ': Review the tables and list any missing references.',
    ),
    '<strong>Leave this as text</strong>',
  ].join(String.fromCharCode(10, 10));
  const review = (id: string, payload: unknown) =>
    pushToRenderer(launched, {
      command: 'desktop:showPrompt',
      message: {
        _tag: 'Request',
        tag: 'reviewBot',
        id,
        headers: [],
        payload,
      },
    });
  await review('91001', {
    kind: 'start',
    project,
    name: 'Atlas',
    model: 'GPT-6.3 Astra',
    agent: 'texra',
    instruction,
  });
  const dialog = page.locator('wa-dialog.desktop-review');
  await expect(
    page.getByRole('dialog', { name: 'Start a task in Atlas?' }),
  ).toBeVisible();
  await expect(dialog.getByText(project, { exact: true })).toBeVisible();
  await expect(dialog.getByText('GPT-6.3 Astra')).toBeVisible();
  const text = dialog.getByRole('region', { name: 'Instructions' });
  await expect(text).toHaveText(instruction);
  expect(await text.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(
    true,
  );
  await expect(
    dialog.getByRole('button', { name: 'Start task' }),
  ).toBeInViewport();
  await review('91002', {
    kind: 'send',
    project,
    name: 'Atlas',
    title: 'Review tables',
    task: 'abcdef123456',
    instruction: 'Keep appendix B.',
  });
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.screenshot({
    path: test.info().outputPath('bot-review.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await expect(
    page.getByRole('dialog', { name: 'Send a message in Atlas?' }),
  ).toBeVisible();
  const next = dialog;
  await expect(next.getByText('Review tables')).toBeVisible();
  await expect(next.getByText('abcdef123456')).toBeVisible();
  await next.getByRole('button', { name: 'Send message' }).click();
  await expect(next).toHaveCount(0);
});

test('pin Bot above other projects and keep its draft', async ({
  launch,
  profile,
}) => {
  const { page } = await launch({ DEEPSEEK_API_KEY: 'synthetic-deepseek-key' });
  await dismissOnboarding(page);
  await page.locator('#shellBot').click();
  await expect(page.locator('.shell-workspace-project')).toHaveText('Bot');
  const rows = page.locator('.shell-project-row');
  await expect(rows.first()).toHaveText('Bot');
  const marks = page.locator('.shell-project-mark');
  await expect(marks).toHaveText(['', 'PR']);
  await expect(marks.first().locator('wa-icon')).toHaveAttribute(
    'name',
    'robot',
  );
  await expect(page.locator('#shellNewTask')).toBeVisible();
  await expect(
    page.locator('session-composer:visible model-picker'),
  ).toBeVisible();
  const draft = page
    .locator('session-composer:visible textarea:visible')
    .first();
  await draft.fill('Which tasks need my attention?');
  await expect(page.locator('.shell-sidebar-scroll #shellBot')).toHaveCount(0);
  await page.getByRole('button', { name: 'Bot history' }).click();
  await expect(page.locator('.desktop-command-palette')).toContainText(
    'No conversations yet',
  );
  await page.keyboard.press('Escape');
  await rows.nth(1).click();
  await expect(page.locator('.shell-workspace-project')).not.toHaveText('Bot');
  const file = join(profile.dataRoot, 'Personal', 'note.txt');
  writeFileSync(file, 'A personal note.');
  await rows.first().click();
  await expect(rows).toHaveCount(2);
  await expect(page.locator('.shell-workspace-project')).toHaveText('Bot');
  await expect(draft).toHaveValue('Which tasks need my attention?');
  await page.locator('#shellToggleSidePanel').click();
  await expect(
    page.getByText('note.txt', { exact: true }).first(),
  ).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('bot.png') });
});

test('offers sign-in again when the active account has expired', async ({
  profile,
  launch,
}) => {
  const secrets = seedAccounts(profile.dataRoot);
  writeFileSync(join(secrets, 'auth.chatgpt.active'), 'cccc');
  const launched = await launch();
  await dismissOnboarding(launched.page);
  await setSettingsTab(launched, 'models');
  const account = launched.page
    .locator('subscription-account-row')
    .filter({ hasText: 'carol@example.com' });
  await expect(
    account.getByRole('button', { name: 'Sign in to carol@example.com again' }),
  ).toBeVisible();
  await expect(account).not.toContainText('In use');
  // The default keeps the subscription selected even when it needs sign-in.
  await expect(
    launched.page
      .getByRole('region', { name: 'ChatGPT' })
      .getByRole('switch', { name: 'Use an API key instead' }),
  ).not.toBeChecked();
});

test('choose a coding plan from Welcome and list the latest models first', async ({
  launch,
}) => {
  const { page } = await launch({ DEEPSEEK_API_KEY: 'synthetic-deepseek-key' });
  const welcome = page.locator('welcome-page');
  await welcome.locator('#welcomeAddModelsButton').click();
  await expect(welcome.locator('#onboarding-grok')).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('welcome.png') });
  await welcome.locator('#onboardingCodingPlans').click();
  const settings = page.locator('wa-dialog.desktop-settings-overlay');
  for (const provider of ['kimiCode', 'glm']) {
    await expect(
      settings.locator(`subscriptions-tab #provider-key-set-${provider}`),
    ).toBeVisible();
  }
  // No Kimi Code key is set here, so keyPlanOn reports the switch as off.
  await expect(
    settings.getByRole('switch', { name: 'Use Kimi Code' }),
  ).not.toBeChecked();
  await expect(
    settings.getByRole('switch', { name: 'Use GLM Coding Plan' }),
  ).not.toBeChecked();
  await settings.locator('.coding-plan').last().scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath('coding-plans.png') });
  await settings.locator('[data-section="models"]').click();
  const list = settings.locator('model-selection-list');
  await list
    .locator('.provider-group-name')
    .filter({ hasText: 'OpenAI' })
    .click();
  await expect(list.locator('.model-name').first()).toHaveText('GPT-6.3 Astra');
  await page.screenshot({ path: test.info().outputPath('model-order.png') });
});
