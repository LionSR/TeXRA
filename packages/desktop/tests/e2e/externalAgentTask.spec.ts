import { mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

import {
  dismissOnboarding,
  expect,
  setSettingsTab,
  showLauncher,
  test,
} from './electronApp.js';

/**
 * A task run on a coding agent in place of TeXRA's own: the new-task form
 * offers the agents the plugins register, the task's transcript is the
 * agent's answer, and a later message continues the agent's own session.
 * The agent is a script named `agy` on the search path that speaks the
 * Agent Client Protocol as the Antigravity CLI does; no model of TeXRA's
 * and no credential is involved.
 */

const FAKE_AGY = `#!/usr/bin/env node
if (process.argv[2] === 'models') {
  console.log('sample-high\\tSample (High)\\nsample-low\\tSample (Low)');
  process.exit(0);
}
if (process.argv[2] === 'login') process.exit(1);
let model;
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
let session = 'new session';
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1 } });
  else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's-1' } });
  else if (m.method === 'session/resume') { session = 'resumed ' + m.params.sessionId; send({ id: m.id, result: {} }); }
  else if (m.method === 'session/set_model') { model = m.params.modelId; send({ id: m.id, result: {} }); }
  else if (m.method === 'session/set_mode') send({ id: m.id, result: {} });
  else if (m.method === 'session/prompt') {
    send({ method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', messageId: 'm-1', content: { type: 'text', text: 'agy heard: ' + m.params.prompt[0].text + ' (' + session + ', ' + model + ')' } } } });
    const finish = () => send({ id: m.id, result: { stopReason: 'end_turn' } });
    // Hold the first turn until the test has inspected the running task.
    const fs = require('node:fs');
    const release = require('node:path').join(__dirname, 'finish');
    if (fs.existsSync(release)) finish();
    else fs.watchFile(release, { interval: 50 }, () => {
      if (!fs.existsSync(release)) return;
      fs.unwatchFile(release);
      finish();
    });
  }
});
`;

test.skip(process.platform === 'win32', 'the stand-in agent is a shell script');

test('starts a task on a coding agent from the form, and a message continues its session', async ({
  profile,
  launch,
}) => {
  const bin = join(profile.home, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'agy'), FAKE_AGY, { mode: 0o755 });
  const launched = await launch({
    PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
  });
  const { page } = launched;
  await dismissOnboarding(page);

  // The Models page lists a coding-agent CLI the probe found, off until its
  // plugin is switched on.
  await setSettingsTab(launched, 'models');
  const settings = page.locator('wa-dialog.desktop-settings-overlay');
  const cliAgents = settings.locator('.cli-agents-section');
  await expect(
    cliAgents.getByRole('heading', { name: 'Coding agent CLIs' }),
  ).toBeVisible();
  const antigravity = cliAgents.getByRole('status', {
    name: 'Google Antigravity CLI',
    exact: true,
  });
  await expect(antigravity).toBeVisible();
  await expect(antigravity).toHaveText('Detected');
  await expect(antigravity).toHaveAccessibleDescription(
    /Not signed in\.[\s\S]*Its plugin is off/,
  );
  await cliAgents.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: test.info().outputPath('coding-agent-clis.png'),
    animations: 'disabled',
  });

  const setAgentEnabled = async (enabled: boolean) => {
    await settings
      .getByRole('button', { name: 'Google Antigravity CLI', exact: true })
      .click();
    const permission = settings.getByRole('switch', {
      name: 'Available to agents',
      exact: true,
    });
    await expect(permission).toBeChecked({ checked: !enabled });
    await permission.setChecked(enabled, { force: true });
    await page.keyboard.press('Escape');
    await expect(settings.getByRole('dialog')).toBeHidden();
  };
  await setSettingsTab(launched, 'plugins');
  await setAgentEnabled(true);

  await showLauncher(launched);
  const form = page.locator('progress-app session-composer.launch-composer');
  await form.locator('#composer-agent').click();
  await form
    .getByRole('menuitemcheckbox', { name: 'Google Antigravity CLI' })
    .click();
  await form.locator('#composer-model').click();
  await form.getByRole('option', { name: 'Sample', exact: true }).click();
  await expect(form.locator('model-picker [role=listbox]')).toBeHidden();
  await form.locator('#composer-model').click();
  await form.getByRole('radio', { name: 'Low', exact: true }).click();
  await expect(form.locator('#composer-model')).toContainText('Low');
  await page.screenshot({
    path: test.info().outputPath('agent-model.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  await form.locator('#composer-agent').click();
  await form
    .getByRole('menuitemcheckbox', { name: 'TeXRA', exact: true })
    .click();
  await expect(form.locator('#composer-model')).not.toContainText('Sample');
  await form.locator('#composer-agent').click();
  await form
    .getByRole('menuitemcheckbox', { name: 'Google Antigravity CLI' })
    .click();
  await expect(form.locator('#composer-model')).toContainText('Low');
  const instruction = form.getByRole('textbox', { name: 'Instruction' });
  await instruction.fill('First question');

  // With the draft's plugin off, the menu must still lead to its settings
  // without offering the disabled agent or changing the draft.
  await setSettingsTab(launched, 'plugins');
  await setAgentEnabled(false);
  // Leave Settings on a different page so reopening the last page cannot pass.
  await setSettingsTab(launched, 'models');
  await expect(antigravity).toHaveAccessibleDescription(/Its plugin is off/);
  await page.keyboard.press('Escape');
  await expect(settings.getByRole('dialog')).toBeHidden();
  const agentMenu = form.getByRole('button', {
    name: /Agent that runs the task: .*\(unavailable\)/,
  });
  await agentMenu.press('Enter');
  const manage = form.getByRole('menuitem', { name: 'Manage agent plugins' });
  await expect(manage).toBeVisible();
  await expect(
    form.getByRole('menuitemcheckbox', { name: 'Google Antigravity CLI' }),
  ).toHaveCount(0);
  await page.keyboard.press('End');
  await expect(manage).toBeFocused();
  await page.screenshot({
    path: test.info().outputPath('agent-plugins.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Enter');
  await setAgentEnabled(true);
  await expect(instruction).toHaveValue('First question');
  await expect(form.locator('#composer-model')).toContainText('Low');
  await form.getByRole('button', { name: 'Start task' }).click();
  const app = page.locator('progress-app');
  const running = page.locator('.shell-project-runs run-tab');
  await expect(
    running.getByRole('button', { name: /Status: Running/ }),
  ).toBeVisible();
  await running.hover();
  await expect(running.locator('#run-tab-actions')).toHaveCount(0);
  await page.getByRole('button', { name: 'Task actions', exact: true }).click();
  const actions = page.locator('run-header wa-dropdown-item');
  await expect(actions.filter({ hasText: 'Copy diagnostics' })).toBeVisible();
  await expect(actions.filter({ hasText: /Rename/ })).toHaveCount(0);
  await page.screenshot({
    path: test.info().outputPath('running-actions.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  writeFileSync(join(bin, 'finish'), '');

  await expect(app).toContainText(
    'agy heard: First question (new session, sample-low)',
    {
      timeout: 30_000,
    },
  );

  const followUp = app.locator('session-composer:not(.launch-composer)');
  await expect(followUp.locator('#composer-model')).toContainText('Low');
  await setSettingsTab(launched, 'plugins');
  await setAgentEnabled(false);
  await expect(followUp.locator('#composer-model')).toHaveCount(0);
  await expect(followUp.locator('#composer-text')).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('agent-disabled.png'),
    animations: 'disabled',
  });
  await setSettingsTab(launched, 'plugins');
  await setAgentEnabled(true);
  await expect(followUp.locator('#composer-model')).toContainText('Low');
  await followUp.locator('#composer-model').click();
  await followUp.getByRole('radio', { name: 'High', exact: true }).click();
  await expect(followUp.locator('#composer-model')).toContainText('High');
  await page.keyboard.press('Escape');
  await followUp.locator('#composer-text').fill('Second question');
  await followUp.getByRole('button', { name: 'Send follow-up' }).click();
  await expect(app).toContainText(
    'agy heard: Second question (resumed s-1, sample-high)',
    {
      timeout: 30_000,
    },
  );
});
