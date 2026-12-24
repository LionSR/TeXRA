import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';

import { rememberOpenProject } from '../../../../scripts/desktop-package-smoke-environment.mjs';

import {
  dismissOnboarding,
  expect,
  type LaunchedApp,
  type Profile,
  setSettingsTab,
  showLauncher,
  test,
} from './electronApp.js';
import { serveModel, useModelAt } from './modelEndpoint.js';

/**
 * Codex Cloud, as TeXRA's own agent calls it and as a person gives it a whole
 * task. The CLI is a script named `codex` on the search path: it takes the
 * arguments codex-cli 0.179.0 takes with `--cloud`, refuses the ones that
 * refuses, and prints its events. No sign-in and no network is involved.
 */

const THREAD = '0199a213-81c0-7800-8aa1-bbab2a035a53';

const FAKE_CODEX = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const note = (entry) =>
  fs.appendFileSync(path.join(__dirname, 'codex.jsonl'), JSON.stringify(entry) + '\\n');
const fail = (message) => {
  console.error('Error: ' + message);
  process.exit(1);
};
const args = process.argv.slice(2);
if (args[0] === '--version') {
  console.log('codex-cli 0.179.0');
  process.exit(0);
}
if (args.shift() !== 'exec') process.exit(2);
const flags = new Map();
while (args[0]?.startsWith('--')) {
  const [name, value] = args.shift().split('=');
  flags.set(name, value);
}
for (const name of flags.keys())
  if (!['--cloud', '--json', '--skip-git-repo-check', '--model', '--env'].includes(name))
    fail('--cloud cannot apply ' + name);
if (!flags.has('--cloud') || !flags.has('--json')) process.exit(2);
let thread;
if (args[0] === 'resume') {
  if (flags.has('--model') || flags.has('--env'))
    fail("Cloud resume uses the thread's saved environment and model");
  thread = args[2];
  if (!/^[0-9a-f-]{36}$/.test(thread)) fail('remote resume requires a thread UUID');
  args.splice(0, 3);
}
if (args.join() !== '-') fail('unexpected arguments ' + args.join(' '));
if (!fs.existsSync(path.join(__dirname, 'signed-in')))
  fail('Sign in with ChatGPT and reopen Codex to use Cloud.');
const emit = (event) => console.log(JSON.stringify(event));
const prompt = fs.readFileSync(0, 'utf8');
note({ prompt, thread, model: flags.get('--model'), cwd: process.cwd() });
emit({ type: 'thread.started', thread_id: '${THREAD}' });
emit({ type: 'turn.started' });
if (prompt.includes('Lose the connection')) fail('cloud connection lost');
if (prompt.includes('Work for a long time')) {
  // The CLI stops the cloud turn on SIGINT, and on nothing else.
  process.on('SIGINT', () => {
    note({ stopped: true });
    process.exit(130);
  });
  emit({ type: 'item.started', item: { id: 'c', type: 'command_execution', command: 'lake build', aggregated_output: '', status: 'in_progress' } });
  setInterval(() => {}, 1000);
} else {
  emit({ type: 'item.completed', item: { id: 'c', type: 'command_execution', command: 'lake build', aggregated_output: 'Build completed', exit_code: 0, status: 'completed' } });
  emit({ type: 'item.completed', item: { id: 'm', type: 'agent_message', text: 'Cloud checked: ' + prompt } });
  emit({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 4, reasoning_output_tokens: 0 } });
}
`;

test.skip(process.platform === 'win32', 'the stand-in CLI is a script');

/** Put the stand-in CLI on the search path, where nothing installed on this
 *  machine is found before it. */
function installCodex({ home }: Profile) {
  const bin = join(home, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'codex'), FAKE_CODEX, { mode: 0o755 });
  return {
    env: {
      PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
      NPM_CONFIG_PREFIX: home,
    },
    signIn: () => writeFileSync(join(bin, 'signed-in'), ''),
    /** What the CLI was asked, a line for each turn and each stop. */
    turns: (): unknown[] =>
      readFileSync(join(bin, 'codex.jsonl'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
  };
}

async function turnOnCodexCloud(launched: LaunchedApp): Promise<void> {
  const { page } = launched;
  await setSettingsTab(launched, 'plugins');
  const settings = page.locator('wa-dialog.desktop-settings-overlay');
  await settings
    .getByRole('button', { name: 'Codex Cloud', exact: true })
    .click();
  const permission = settings.getByRole('switch', {
    name: 'Available to agents',
    exact: true,
  });
  // Off until a person turns it on, whatever the CLI found can do.
  await expect(permission).toBeChecked({ checked: false });
  await page.screenshot({
    path: test.info().outputPath('plugin.png'),
    animations: 'disabled',
  });
  await permission.setChecked(true, { force: true });
  await page.keyboard.press('Escape');
  await expect(settings.getByRole('dialog')).toBeHidden();
  await page.keyboard.press('Escape');
}

test("TeXRA's agent starts a cloud thread and continues it by its id after the connection drops", async ({
  profile,
  launch,
}) => {
  test.setTimeout(120_000);
  const codex = installCodex(profile);
  codex.signIn();
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: profile.workspaceRoot });
  git('init', '--quiet');
  git('remote', 'add', 'origin', 'git@github.com:example/lemma.git');
  const results: string[] = [];
  const { server, url } = await serveModel((request) => {
    if (!request.tools?.length) return 'Check in the cloud';
    results.splice(
      0,
      results.length,
      ...request.input
        .filter(({ type }) => type === 'function_call_output')
        .map(({ output }) => JSON.stringify(output)),
    );
    const text = JSON.stringify(request.input);
    if (text.includes('Cloud checked: Go on')) return 'The cloud confirms it.';
    if (results.length === 0)
      return {
        title: 'Ask Codex Cloud',
        code: "return (await tools.codex_cloud({ prompt: 'Lose the connection', model: null, environment: '', thread_id: '' })).output;",
      };
    const thread = /thread-id=\\"([^"\\]+)\\"/.exec(text)?.[1];
    if (thread !== undefined && results.length === 1)
      return {
        title: 'Continue the thread',
        code: `return (await tools.codex_cloud({ prompt: 'Go on', thread_id: '${thread}' })).output;`,
      };
    return 'Waiting for Codex Cloud.';
  });
  try {
    await rememberOpenProject(profile.dataRoot, profile.workspaceRoot);
    useModelAt(url, profile.dataRoot);
    const launched = await launch(codex.env);
    const { page } = launched;
    await dismissOnboarding(page);
    await turnOnCodexCloud(launched);
    await showLauncher(launched);
    const form = page.locator('progress-app session-composer.launch-composer');
    await form
      .getByRole('textbox', { name: 'Instruction' })
      .fill('Have Codex Cloud check Lemma 3');
    await form.locator('#composer-model').click();
    await form
      .getByRole('option', { name: /^DeepSeek .*Flash/ })
      .first()
      .click();
    await page.keyboard.press('Escape');
    await form.getByRole('button', { name: 'Start task' }).click();

    const conversation = page.locator('run-conversation');
    await expect(conversation).toContainText('The cloud confirms it.', {
      timeout: 60_000,
    });
    await page.screenshot({
      path: test.info().outputPath('delegated.png'),
      animations: 'disabled',
    });
    // The calling agent was told what the cloud agent works from.
    expect(results[0]).toContain('GitHub repository example/lemma');
    expect(codex.turns()).toEqual([
      { prompt: 'Lose the connection', cwd: profile.workspaceRoot },
      { prompt: 'Go on', thread: THREAD, cwd: profile.workspaceRoot },
    ]);
  } finally {
    server.close();
    server.closeAllConnections();
  }
});

test('a person gives Codex Cloud a task, continues its thread and stops its turn in the cloud', async ({
  profile,
  launch,
}) => {
  test.setTimeout(120_000);
  const codex = installCodex(profile);
  const launched = await launch(codex.env);
  const { page } = launched;
  await dismissOnboarding(page);
  await turnOnCodexCloud(launched);

  await showLauncher(launched);
  const form = page.locator('progress-app session-composer.launch-composer');
  await form.locator('#composer-agent').click();
  await form.getByRole('menuitemcheckbox', { name: 'Codex Cloud' }).click();
  await form.locator('#composer-model').click();
  await expect(
    form.getByRole('option', { name: 'Cloud default' }),
  ).toBeVisible();
  await form.getByRole('option', { name: /GPT/ }).first().click();
  await page.keyboard.press('Escape');
  await form
    .getByRole('textbox', { name: 'Instruction' })
    .fill('First question');
  await page.screenshot({
    path: test.info().outputPath('agent-menu.png'),
    animations: 'disabled',
  });
  await form.getByRole('button', { name: 'Start task' }).click();

  // Signed out, the conversation says why the task failed and what to run.
  const conversation = page.locator('run-conversation');
  await expect(conversation).toContainText('Run `codex login` in a terminal', {
    timeout: 30_000,
  });
  await page.screenshot({
    path: test.info().outputPath('signed-out.png'),
    animations: 'disabled',
  });
  codex.signIn();
  const followUp = page.locator(
    'progress-app session-composer:not(.launch-composer)',
  );
  const send = async (text: string) => {
    await followUp.locator('#composer-text').fill(text);
    await followUp.getByRole('button', { name: 'Send follow-up' }).click();
  };
  await send('First question');

  // The project is not on GitHub: the person is told the agent has no files.
  await expect(conversation).toContainText('Cloud checked: First question', {
    timeout: 30_000,
  });
  await conversation
    .getByText(/^Worked for/)
    .last()
    .click();
  await expect(conversation).toContainText('no GitHub remote');
  await conversation.getByRole('button', { name: /ran 1 command/ }).click();
  await expect(conversation).toContainText('lake build');
  await page.screenshot({
    path: test.info().outputPath('answered.png'),
    animations: 'disabled',
  });

  await send('Second question');
  await expect(conversation).toContainText('Cloud checked: Second question', {
    timeout: 30_000,
  });

  await send('Work for a long time');
  await expect.poll(() => codex.turns()).toHaveLength(3);
  await page
    .locator('run-header')
    .getByRole('button', { name: 'Stop', exact: true })
    .click();
  await expect
    .poll(() => codex.turns().at(-1), { timeout: 15_000 })
    .toEqual({ stopped: true });
  await page.screenshot({
    path: test.info().outputPath('stopped.png'),
    animations: 'disabled',
  });
  expect(codex.turns()).toEqual([
    {
      prompt: 'First question',
      model: expect.stringMatching(/^gpt-/),
      cwd: profile.workspaceRoot,
    },
    { prompt: 'Second question', thread: THREAD, cwd: profile.workspaceRoot },
    {
      prompt: 'Work for a long time',
      thread: THREAD,
      cwd: profile.workspaceRoot,
    },
    { stopped: true },
  ]);

  // Bot works through TeXRA's tools, which the cloud cannot reach: with no
  // other agent on, it has none to choose.
  await page.locator('#shellBot').click();
  const bot = page.locator(
    'progress-app:visible session-composer.launch-composer',
  );
  await expect(bot.getByRole('textbox', { name: 'Instruction' })).toBeVisible();
  await expect(bot.locator('#composer-model')).toBeVisible();
  await expect(bot.locator('#composer-agent')).toHaveCount(0);
});
