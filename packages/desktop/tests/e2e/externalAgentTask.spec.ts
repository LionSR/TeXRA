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
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
let session = 'new session';
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1 } });
  else if (m.method === 'session/new') send({ id: m.id, result: { sessionId: 's-1' } });
  else if (m.method === 'session/resume') { session = 'resumed ' + m.params.sessionId; send({ id: m.id, result: {} }); }
  else if (m.method === 'session/set_mode') send({ id: m.id, result: {} });
  else if (m.method === 'session/prompt') {
    send({ method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', messageId: 'm-1', content: { type: 'text', text: 'agy heard: ' + m.params.prompt[0].text + ' (' + session + ')' } } } });
    send({ id: m.id, result: { stopReason: 'end_turn' } });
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

  await setSettingsTab(launched, 'plugins');
  const settings = page.locator('wa-dialog.desktop-settings-overlay');
  await settings
    .getByRole('button', { name: 'Google Antigravity CLI', exact: true })
    .click();
  await settings
    .getByRole('switch', { name: 'Available to agents', exact: true })
    .check({ force: true });
  await page.keyboard.press('Escape');

  await showLauncher(launched);
  const form = page.locator('progress-app session-composer.launch-composer');
  await form.locator('#composer-agent').click();
  await form
    .getByRole('menuitemcheckbox', { name: 'Google Antigravity CLI' })
    .click();
  await form.locator('#composer-text').fill('First question');
  await form.getByRole('button', { name: 'Start task' }).click();
  const app = page.locator('progress-app');
  await expect(app).toContainText('agy heard: First question (new session)', {
    timeout: 30_000,
  });

  const followUp = app.locator('session-composer:not(.launch-composer)');
  await followUp.locator('#composer-text').fill('Second question');
  await followUp.getByRole('button', { name: 'Send follow-up' }).click();
  await expect(app).toContainText('agy heard: Second question (resumed s-1)', {
    timeout: 30_000,
  });
});
