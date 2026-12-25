import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

import {
  closeTexraApp,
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
if (process.argv[2] === '--version') {
  console.log('agy 1.6.1');
  process.exit(0);
}
if (process.argv[2] === 'usage') {
  const groups = [{ name: 'Sample', buckets: [{ window: 'weekly', remaining_fraction: 0.37 }] }];
  console.log(JSON.stringify({ status: 'SUCCESS', command: { name: 'usage', data: { groups } } }));
  process.exit(0);
}
if (process.argv[2] === 'models') {
  console.log('sample-high\\tSample (High)\\nsample-low\\tSample (Low)');
  process.exit(0);
}
if (process.argv[2] === 'login') process.exit(1);
let model = 'CLI default';
let server;
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const permissions = new EventEmitter();
async function reply(prompt) {
  const bot = prompt.startsWith('Coordinate') || prompt.includes('<task-result');
  assert.equal(server.type, 'http');
  assert.match(server.url, /^http:\\/\\/127\\.0\\.0\\.1:\\d+\\/mcp$/);
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  const post = (body) => fetch(server.url, { method: 'POST', headers, body: JSON.stringify(body) });
  let id = 0;
  async function rpc(method, params = {}) {
    const response = await post({ jsonrpc: '2.0', ...(method.startsWith('notifications/') ? {} : { id: ++id }), method, params });
    assert(response.ok, method + ' returned ' + response.status);
    if (response.headers.has('mcp-session-id'))
      headers['mcp-session-id'] = response.headers.get('mcp-session-id');
    if (!method.startsWith('notifications/')) return (await response.json()).result;
  }
  const call = (name, args) => rpc('tools/call', { name, arguments: args });
  const result = async (name, args) => {
    const response = await call(name, args);
    assert(!response.isError, response.content[0].text);
    return JSON.parse(response.content[0].text);
  };
  assert.equal((await post({})).status, 401);
  headers.authorization = server.headers.find(({ name }) => name === 'Authorization').value;
  headers.origin = 'https://unrelated.example';
  assert.equal((await post({})).status, 403);
  delete headers.origin;
  const init = await rpc('initialize', { protocolVersion: '2025-11-25', clientInfo: { name: 'test', version: '1' }, capabilities: {} });
  if (bot) assert(init.instructions.includes('session') && init.instructions.includes('project_executions'));
  headers['mcp-protocol-version'] = init.protocolVersion;
  await rpc('notifications/initialized');
  const { tools } = await rpc('tools/list');
  if (!bot) {
    assert.deepEqual(tools.map(({ name }) => name), ['sessions']);
    const listed = await call('sessions', { action: 'list' });
    assert(!listed.isError && listed.content[0].text.includes('(you)'), listed.content[0].text);
    return 'agy heard: ' + prompt + ' (' + session + ', ' + model + ')';
  }
  assert.deepEqual(tools.map(({ name }) => name).sort(),
    ['ask_user_question', 'coordinate', 'program', 'project_executions', 'projects', 'resources', 'session', 'slack']);
  const toolCall = { name: 'call_mcp_tool', kind: 'execute', rawInput: {
    ServerName: server.name, ToolName: 'session', Arguments: { action: 'current' }
  } };
  const options = ['allow_once', 'reject_once'].map(kind => ({ kind, optionId: kind }));
  send({ id: 'check', method: 'session/request_permission', params: { toolCall, options } });
  const [decision] = await once(permissions, 'check');
  assert.equal(decision.outcome.optionId, 'allow_once');
  assert((await call('project_executions', {action: 'kill', task:'123456789abc'})).isError);
  assert((await call('project_executions', {action: 'query', sql: 'SELECT 1'})).isError);
  const current = await result('session', { action: 'current', instruction: null });
  assert.equal(current.agent, 'antigravity');
  const { open } = await result('projects', {action: 'list'});
  const [project] = open;
  assert(project && project !== current.project);
  if (prompt.includes('<task-result')) {
    assert.equal(session, 'resumed s-1');
    assert(prompt.includes('agent="antigravity"'));
    const task = prompt.match(/<task-result id="([^"]+)"/)[1];
    const answer = await result('coordinate', { action: 'result', project, task });
    if (prompt.includes('agy heard: Run the worker')) {
      assert(answer.reply.includes('agy heard: Run the worker'));
      await result('coordinate', { action: 'send', task, project, instruction: 'Continue the worker' });
      return 'Sent a follow-up';
    }
    assert(answer.reply.includes('agy heard: Continue the worker (resumed s-1'));
    return 'Worker reported to bot on ' + session;
  }
  assert.equal(prompt, 'Coordinate here');
  const { models } = await result('session', { action: 'models' });
  assert(models.some(model => model.efforts?.variants?.some(variant => variant.value.endsWith('sample-low'))));
  const status = await result('project_executions', { action: 'status', task:current.task });
  assert.equal(status.project, current.project);
  assert((await call('project_executions', { action: 'wait', task:current.task })).isError);
  assert(Array.isArray((await result('program', {action:'list'})).programs));
  const resources = await result('resources', {});
  assert(resources.now);
  const account = resources.agents.find(({ agent }) => agent === 'antigravity');
  assert.equal(account.quota.windows[0].remainingPercent, 37);
  const start = (instruction) => result('coordinate', {action: 'start', project, instruction});
  assert.equal((await start('Decline this task')).status, 'declined');
  assert.equal((await start('Run the worker')).status, 'started');
  return 'Worker started with approval';
}
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
let session = 'new session';
require('node:readline').createInterface({ input: process.stdin }).on('line', async (line) => {
  const m = JSON.parse(line);
  if (m.id === 'check') return permissions.emit(m.id, m.result);
  if (m.method === 'initialize') send({ id: m.id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: {http:true} } } });
  else if (m.method === 'session/new' || m.method === 'session/resume') {
    [server] = m.params.mcpServers;
    if (m.params.sessionId) session = 'resumed ' + m.params.sessionId;
    send({ id: m.id, result: { sessionId: 's-1' } });
  }
  else if (m.method === 'session/set_model') { model = m.params.modelId; send({ id: m.id, result: {} }); }
  else if (m.method === 'session/set_mode') send({ id: m.id, result: {} });
  else if (m.method === 'session/prompt') {
    const text = await reply(m.params.prompt[0].text).catch((error) => 'Agent check failed: ' + error.message);
    send({ method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', messageId: 'm-1', content: { type: 'text', text } } } });
    const finish = () => send({ id: m.id, result: { stopReason: 'end_turn' } });
    // Hold a worker's turn while the test inspects or closes the app over it.
    const fs = require('node:fs');
    const release = require('node:path').join(__dirname, 'finish');
    if (!text.startsWith('agy heard: ') || fs.existsSync(release)) finish();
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
  const env = { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` };
  const launched = await launch(env);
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
    name: 'Antigravity',
    exact: true,
  });
  await expect(antigravity).toBeVisible();
  await expect(antigravity).toHaveText('Off');
  await expect(antigravity).toHaveAccessibleDescription(/Not signed in\./);
  await cliAgents.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: test.info().outputPath('coding-agent-clis.png'),
    animations: 'disabled',
  });

  const setAgentEnabled = async (enabled: boolean) => {
    await settings
      .getByRole('button', { name: 'Antigravity', exact: true })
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
  await form.getByRole('menuitemcheckbox', { name: 'Antigravity' }).click();
  await form.locator('#composer-model').click();
  await form.getByRole('option', { name: 'Sample', exact: true }).click();
  await expect(form.locator('model-picker [role=listbox]')).toBeHidden();
  await form.locator('#composer-model').click();
  await form.getByRole('button', { name: 'Low', exact: true }).click();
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
  await form.getByRole('menuitemcheckbox', { name: 'Antigravity' }).click();
  await expect(form.locator('#composer-model')).toContainText('Low');
  const instruction = form.getByRole('textbox', { name: 'Instruction' });
  await instruction.fill('First question');

  // With the draft's plugin off, the menu must still lead to its settings
  // without offering the disabled agent or changing the draft.
  await setSettingsTab(launched, 'plugins');
  await setAgentEnabled(false);
  // Leave Settings on a different page so reopening the last page cannot pass.
  await setSettingsTab(launched, 'models');
  await expect(antigravity).toHaveText('Off');
  await page.keyboard.press('Escape');
  await expect(settings.getByRole('dialog')).toBeHidden();
  const agentMenu = form.getByRole('button', {
    name: /Agent that runs the task: .*\(unavailable\)/,
  });
  await agentMenu.press('Enter');
  const manage = form.getByRole('menuitem', { name: 'Manage agent plugins' });
  await expect(manage).toBeVisible();
  await expect(
    form.getByRole('menuitemcheckbox', { name: 'Antigravity' }),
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
  await followUp.getByRole('button', { name: 'High', exact: true }).click();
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
  // A normal chat and the worker above get only `sessions`. A new
  // Bot conversation can direct only an approved task and gets
  // its result on the original ACP thread.
  rmSync(join(bin, 'finish'));
  await page.locator('#shellBot').click();
  await expect(page.locator('.shell-workspace-project')).toHaveText('Bot');
  const bot = page.locator('progress-app:visible');
  const composer = bot.locator('session-composer.launch-composer');
  await composer.locator('#composer-agent').click();
  await composer.getByRole('menuitemcheckbox', { name: 'Antigravity' }).click();
  await composer
    .getByRole('textbox', { name: 'Instruction' })
    .fill('Coordinate here');
  await composer.getByRole('button', { name: 'Start task' }).click();
  const review = page.locator('wa-dialog.desktop-review');
  await expect(review).toContainText('Decline this task');
  await review.getByRole('button', { name: 'Cancel' }).click();
  await expect(review).toContainText('Run the worker');
  await expect(review).toContainText(profile.workspaceRoot);
  await expect(review).toContainText('antigravity');
  await review.getByRole('button', { name: 'Start task' }).click();
  await expect(bot).toContainText('Worker started with approval');

  // The worker finishes in the service while the app is closed. Bot hears of
  // it once the app is open again, and of the next turn as it finishes.
  await closeTexraApp(launched);
  writeFileSync(join(bin, 'finish'), '');
  const { page: reopened } = await launch(env);
  const send = reopened.locator('wa-dialog.desktop-review');
  await expect(send).toContainText('Continue the worker', {
    timeout: 15_000,
  });
  await expect(send).toContainText('Run the worker');
  await send.getByRole('button', { name: 'Send message' }).click();
  await reopened.getByRole('button', { name: 'Bot history' }).click();
  await reopened.getByRole('button', { name: 'Coordinate here' }).click();
  const resumed = reopened.locator('progress-app:visible');
  await expect(resumed).toContainText('Worker reported to bot on resumed s-1', {
    timeout: 15_000,
  });
  await expect(resumed).toContainText('antigravity completed');
  await expect(resumed).not.toContainText('<task-result');
  await reopened.screenshot({
    path: test.info().outputPath('bot-worker-result.png'),
    animations: 'disabled',
  });
});
