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
 * Web pages an answer shows: one written in it and one kept in the project,
 * each run in a sandboxed frame. The agent is a script named `agy` that
 * answers any prompt with `answer.md`, so no model is involved.
 */

const FAKE_AGY = `#!/usr/bin/env node
const [command] = process.argv.slice(2);
if (command === '--version') { console.log('agy 1.6.1'); process.exit(0); }
if (command === 'models') { console.log('sample\\tSample'); process.exit(0); }
if (command === 'login' || command === 'usage') process.exit(1);
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') send({ id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } } });
  else if (method === 'session/new') send({ id, result: { sessionId: 's-1' } });
  else if (method === 'session/prompt') {
    const text = require('node:fs').readFileSync(require('node:path').join(__dirname, 'answer.md'), 'utf8');
    send({ method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', messageId: 'm-1', content: { type: 'text', text } } } });
    send({ id, result: { stopReason: 'end_turn' } });
  } else if (id !== undefined) send({ id, result: {} });
});
`;

const ANSWER = `The period grows with the length.

\`\`\`html live
<label>Length <input type="range" id="length" min="1" max="9" value="4"></label>
<output id="period"></output> <tex-math>T = 2\\pi\\sqrt{\\ell/g}</tex-math>
<button id="use">Use this length</button>
<p id="walls"></p>
<script>
  const show = () => {
    period.textContent = (2 * Math.PI * Math.sqrt(length.value / 9.81)).toFixed(2) + ' s';
  };
  const { length, period } = Object.fromEntries(
    ['length', 'period'].map((id) => [id, document.getElementById(id)]),
  );
  length.addEventListener('input', show);
  show();
  document.getElementById('use').addEventListener('click', () => reply('Use a length of ' + length.value + ' m.'));
  reply('Not asked for');
  let reached = [];
  try { parent.document; reached.push('app'); } catch {}
  try { localStorage; reached.push('storage'); } catch {}
  document.getElementById('walls').textContent = 'reached: ' + (reached.join() || 'nothing');
</script>
\`\`\`

![Measured periods](figures/periods.html)

![Not there](figures/missing.html)
`;

const PAGE = `<div id="plot"></div>
<img src="missing.png" alt="">
<script src="scale.js"></script>
<script>
  fetch('periods.json').then((file) => file.json()).then((rows) => {
    document.getElementById('plot').append(
      Plot.plot({ marks: [Plot.dot(rows.map(({ l, t }) => ({ l, t: scale * t })), { x: 'l', y: 't' })] }),
    );
  });
</script>
`;

test.skip(process.platform === 'win32', 'the stand-in agent is a shell script');

test('draws the pages of an answer, which read the project and answer back', async ({
  profile,
  launch,
}) => {
  const bin = join(profile.home, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'agy'), FAKE_AGY, { mode: 0o755 });
  writeFileSync(join(bin, 'answer.md'), ANSWER);
  const figures = join(profile.workspaceRoot, 'figures');
  mkdirSync(figures);
  writeFileSync(join(figures, 'periods.html'), PAGE);
  writeFileSync(join(figures, 'scale.js'), 'const scale = 2;');
  writeFileSync(
    join(figures, 'periods.json'),
    JSON.stringify([1, 2, 3].map((l) => ({ l, t: Math.sqrt(l) }))),
  );
  const launched = await launch({
    PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
  });
  const { page } = launched;
  await dismissOnboarding(page);

  await setSettingsTab(launched, 'plugins');
  const settings = page.locator('wa-dialog.desktop-settings-overlay');
  await settings
    .getByRole('button', { name: 'Antigravity', exact: true })
    .click();
  await settings
    .getByRole('switch', { name: 'Available to agents', exact: true })
    .setChecked(true, { force: true });
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await showLauncher(launched);
  const form = page.locator('progress-app session-composer.launch-composer');
  await form.locator('#composer-agent').click();
  await form.getByRole('menuitemcheckbox', { name: 'Antigravity' }).click();
  await form.getByRole('textbox', { name: 'Instruction' }).fill('Show me');
  await form.getByRole('button', { name: 'Start task' }).click();

  const views = page.locator('live-view');
  await expect(views).toHaveCount(3, { timeout: 30_000 });
  const inline = views.nth(0).frameLocator('iframe');
  await expect(inline.locator('#period')).toHaveText('4.01 s');
  await expect(inline.locator('tex-math math')).toBeVisible();
  await expect(inline.locator('#walls')).toHaveText('reached: nothing');
  await inline.locator('#length').fill('9');
  await expect(inline.locator('#period')).toHaveText('6.02 s');

  // What a page says on its own is dropped; what a person asks for is drafted.
  const message = page.locator(
    'session-composer:not(.launch-composer) #composer-text',
  );
  await expect(message).toHaveValue('');
  await inline.locator('#use').press('Enter');
  await expect(message).toHaveValue('Use a length of 9 m.');

  const file = views.nth(1);
  await expect(
    file.frameLocator('iframe').locator('#plot svg circle'),
  ).toHaveCount(3);
  await expect(file).toContainText('figures/missing.png: No such file');
  await expect(views.nth(2)).toContainText('No such file in the project.');
  await page.screenshot({
    path: test.info().outputPath('live-pages.png'),
    animations: 'disabled',
  });
});
