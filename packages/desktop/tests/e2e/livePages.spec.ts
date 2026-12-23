import { createSocket } from 'node:dgram';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { delimiter, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';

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
 * answers any prompt with `answer.md`, so no model is involved, and keeps the
 * last prompt in `prompt.json`.
 */

const FAKE_AGY = `#!/usr/bin/env node
const [command] = process.argv.slice(2);
if (command === '--version') { console.log('agy 1.6.1'); process.exit(0); }
if (command === 'models') { console.log('sample\\tSample'); process.exit(0); }
if (command === 'login' || command === 'usage') process.exit(1);
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\\n');
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') send({ id, result: { protocolVersion: 1, agentCapabilities: { mcpCapabilities: { http: true } } } });
  else if (method === 'session/new') send({ id, result: { sessionId: 's-1' } });
  else if (method === 'session/prompt') {
    const fs = require('node:fs');
    fs.writeFileSync(__dirname + '/prompt.json', JSON.stringify(params.prompt));
    const text = fs.readFileSync(__dirname + '/answer.md', 'utf8');
    send({ method: 'session/update', params: { sessionId: 's-1', update: { sessionUpdate: 'agent_message_chunk', messageId: 'm-1', content: { type: 'text', text } } } });
    send({ id, result: { stopReason: 'end_turn' } });
  } else if (id !== undefined) send({ id, result: {} });
});
`;

const answer = (web: string) => `The period grows with the length.

\`\`\`html live
<title>Pendulum</title>
<label>Length <input type="range" id="length" min="1" max="9" value="4"></label>
<output id="period"></output> <tex-math>T = 2\\pi\\sqrt{\\ell/g}</tex-math>
<button id="use">Use this length</button>
<p id="walls"></p>
<a href="#walls">See what it reached</a>
<script>
  const show = () => {
    period.textContent = (2 * Math.PI * Math.sqrt(length.value / 9.81)).toFixed(2) + ' s';
    tell({ length: length.valueAsNumber });
  };
  const { length, period } = Object.fromEntries(
    ['length', 'period'].map((id) => [id, document.getElementById(id)]),
  );
  length.addEventListener('input', show);
  show();
  document.getElementById('use').addEventListener('click', () => reply('Use a length of ' + length.value + ' m.'));
  reply('Not asked for');
  const remote = (tag, attributes) =>
    document.head.append(Object.assign(document.createElement(tag), attributes));
  const { nonce } = document.currentScript;
  remote('script', { nonce, src: '${web}/script.js' });
  remote('script', { nonce, type: 'module', textContent: 'import "${web}/module.js"' });
  remote('link', { nonce, rel: 'preload', as: 'script', href: '${web}/preload.js' });
  remote('link', { nonce, rel: 'modulepreload', href: '${web}/modulepreload.js' });
  remote('link', { rel: 'stylesheet', href: '${web}/style.css' });
  import('${web}/import.js').catch(() => {});
  fetch('${web}/fetch').catch(() => {});
  new Image().src = '${web}/image.png';
  new Worker(URL.createObjectURL(new Blob(['try { importScripts("${web}/worker.js"); } catch {}'])));
  let reached = [];
  try { parent.document; reached.push('app'); } catch {}
  try { localStorage; reached.push('storage'); } catch {}
  document.getElementById('walls').textContent = 'reached: ' + (reached.join() || 'nothing');
</script>
<script src="${web}/tag.js"></script>
\`\`\`

![Measured periods](figures/periods.html)

![Not there](figures/missing.html)
`;

const PAGE = `<link rel="stylesheet" href="wide.css" media="(min-width: 5000px)">
<div id="plot"></div>
<p id="keys"></p>
<img src="missing.png" alt="">
<script src="drawing code/draw.js"></script>
<script>
  fetch('periods.json').then((file) => file.json()).then(draw);
  fetch('../.env').then(() => 'read', (error) => error.message).then((said) => {
    document.getElementById('keys').textContent = said;
  });
</script>
`;

const DRAW = `const draw = (rows) =>
  document.getElementById('plot').append(
    Plot.plot({ marks: [Plot.dot(rows, { x: 'l', y: 't' })] }),
  );
`;

test.skip(process.platform === 'win32', 'the stand-in agent is a shell script');

test('draws the pages of an answer, which read the project and answer back', async ({
  profile,
  launch,
}) => {
  const bin = join(profile.home, 'bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'agy'), FAKE_AGY, { mode: 0o755 });
  const requested: (string | undefined)[] = [];
  const web = createServer((request, response) => {
    requested.push(request.url);
    response.end();
  });
  await new Promise<void>((listening) => {
    web.listen(0, '127.0.0.1', listening);
  });
  const { port } = web.address() as AddressInfo;
  writeFileSync(join(bin, 'answer.md'), answer(`http://127.0.0.1:${port}`));
  const figures = join(profile.workspaceRoot, 'figures');
  mkdirSync(figures);
  writeFileSync(join(profile.workspaceRoot, '.env'), 'KEY=secret');
  writeFileSync(join(figures, 'periods.html'), PAGE);
  writeFileSync(join(figures, 'wide.css'), '#plot { display: none; }');
  mkdirSync(join(figures, 'drawing code'));
  writeFileSync(join(figures, 'drawing code', 'draw.js'), DRAW);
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
  // A link to a part of the page stays in it.
  await inline.getByRole('link', { name: 'See what' }).press('Enter');
  await expect(inline.locator('#walls:target')).toBeVisible();

  // What a page says on its own is dropped; what a person asks for is drafted.
  const message = page.locator(
    'session-composer:not(.launch-composer) #composer-text',
  );
  await expect(message).toHaveValue('');
  await inline.locator('#use').press('Enter');
  await expect(message).toHaveValue('Use a length of 9 m.');

  // One reads the project's files, and never those that hold keys.
  const file = views.nth(1);
  await expect(
    file.frameLocator('iframe').locator('#plot svg circle'),
  ).toHaveCount(3);
  await expect(file).toContainText('figures/missing.png: No such file');
  await expect(file.frameLocator('iframe').locator('#keys')).toContainText(
    'starts with a dot',
  );
  await expect(views.nth(2)).toContainText('No such file in the project.');
  // Its style sheet is for a wider page than this one.
  await expect(file.frameLocator('iframe').locator('#plot svg')).toBeVisible();
  // The page tried every way to load something when it started.
  expect(requested).toEqual([]);
  web.close();
  await page.screenshot({
    path: test.info().outputPath('live-pages.png'),
    animations: 'disabled',
  });

  // The agent learns what the person did, in words the person sees too.
  await message.press('Enter');
  const sent =
    'Use a length of 9 m.\n\n[Pages used: `Pendulum` `{"length":9}`]';
  await expect
    .poll(() => JSON.parse(readFileSync(join(bin, 'prompt.json'), 'utf8')))
    .toContainEqual({ type: 'text', text: sent });
  await expect(page.locator('user-message').last()).toContainText(sent);

  // A page that sends its own frame to a PDF on a server reaches nothing.
  const pdfs = await launched.app.evaluateHandle(
    ({ BrowserWindow, session }) => {
      const seen = { refused: [] as string[], asked: [] as string[] };
      session.defaultSession.webRequest.onBeforeRequest(
        { urls: ['texra://pdf/*', 'file:///*'] },
        ({ url }, callback) => {
          seen.asked.push(url);
          callback({});
        },
      );
      // After the app's own listener, so it sees what that one decided.
      for (const { webContents } of BrowserWindow.getAllWindows())
        webContents.on('will-frame-navigate', (event) => {
          if (event.defaultPrevented) seen.refused.push(event.url);
        });
      return seen;
    },
  );
  const elsewhere = 'texra://pdf/server.test/text.pdf';
  await file
    .frameLocator('iframe')
    .locator('#plot')
    .evaluate((_plot, url) => {
      location.href = url;
    }, elsewhere);
  await expect
    .poll(() => pdfs.jsonValue())
    .toEqual({ refused: [elsewhere], asked: [] });

  // No content policy covers WebRTC, and a frame of the page's own has it. The
  // browser ends the pages' process, which Playwright takes for the app's.
  let packets = 0;
  const stun = createSocket('udp4', () => packets++);
  await new Promise<void>((listening) => {
    stun.bind(0, '127.0.0.1', listening);
  });
  await file
    .frameLocator('iframe')
    .locator('#plot')
    .evaluate((plot, port) => {
      const inner = document.createElement('iframe');
      inner.srcdoc = `<script nonce="${document.scripts[0]?.nonce}">
        const peer = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${port}' }] });
        peer.createDataChannel('x');
        peer.createOffer().then((offer) => peer.setLocalDescription(offer));
      </script>`;
      plot.append(inner);
    }, stun.address().port);
  await setTimeout(1500);
  expect(packets).toBe(0);
  stun.close();
  const crashed = await launched.app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) =>
      window.webContents.isCrashed(),
    ),
  );
  expect(crashed).toEqual([false]);
});
