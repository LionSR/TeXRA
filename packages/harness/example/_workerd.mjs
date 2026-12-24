// Runs `16-durable-object.ts` in `workerd`, the runtime behind Cloudflare
// Workers, bundled and served by wrangler as a deployment is. Two projects run
// at once in one JavaScript process. Each is ended twice: while it waits on the
// model, and while it waits for the time the agent asked to go on. Only its
// alarm continues it.
import { deepStrictEqual, rejects, strictEqual } from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

import { createTestHarness } from 'wrangler';

import { formatAnthropicSse } from './_support.ts';

const PROJECTS = ['paper', 'thesis'];
const eachProject = (step) => Promise.all(PROJECTS.map(step));

/** What the agent answers the question with, and the calls that makes. */
const SCRIPT = `
const { output } = await tools.count_words({ text: 'We prove a sharp bound.' });
await tools.wake({ afterSeconds: 8, note: 'Look for reviews.' });
return 'Counted: ' + output;`;
const calls = ['script', 'count_words', 'wake'];
const COUNTED = 'The abstract has five words.';
const LOOKED = 'No reviews yet.';

/** Whether the objects have been ended. Until then the model stays silent
 *  once it has the script's result. */
let ended = false;

// The harness sends what the Worker fetches through here, so this answers in
// the provider's place.
globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  strictEqual(request.url, 'https://api.anthropic.com/v1/messages');
  const body = await request.text();
  const counted = body.includes('Counted: 5 words');
  if (counted && !ended) return new Promise(() => {});
  const turn = body.includes('<wake-note')
    ? { text: LOOKED }
    : counted
      ? { text: COUNTED }
      : { toolCalls: [{ name: 'script', input: { code: SCRIPT } }] };
  return new Response(formatAnthropicSse(turn, counted ? 1 : 0), {
    headers: { 'content-type': 'text/event-stream' },
  });
};

const server = createTestHarness({
  workers: [
    {
      configPath: './wrangler.jsonc',
      vars: { HEARTBEAT_MS: 500 },
      secrets: { ANTHROPIC_API_KEY: 'example-test-key' },
    },
  ],
});

/** What the object of `project` answers to `path`. */
async function ask(project, path) {
  const response = await server.fetch(`http://${project}${path}`);
  const text = await response.text();
  if (!response.ok) throw new Error(`${path}: ${response.status} ${text}`);
  return JSON.parse(text);
}

/** Ask for the project's runs until its one run is as `expected`. */
async function runBecomes(project, expected) {
  const deadline = Date.now() + 20_000;
  for (;;) {
    const runs = await ask(project, '/runs');
    try {
      deepStrictEqual(runs, [expected]);
      console.log(`[16] ${project}: ${JSON.stringify(expected)}`);
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await sleep(100);
    }
  }
}

try {
  await server.listen();
  console.log(`[16] ${await ask('checks', '/check')}`);
  await eachProject((project) => ask(project, '/start'));
  // The request that ends an object fails with it.
  const end = (project) =>
    rejects(server.fetch(`http://${project}/abort`), /ended by the check/);
  const become = (standing, answers) =>
    eachProject((project) => runBecomes(project, { standing, calls, answers }));
  await become('running', []);
  await eachProject(end);
  ended = true;
  await become('waiting', [COUNTED]);
  await eachProject(end);
  await become('waiting', [COUNTED, LOOKED]);
} catch (error) {
  server.debug();
  throw error;
} finally {
  await server.close();
}
