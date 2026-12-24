/**
 * `web_fetch` refuses a name that leads to a private address, on the runtime
 * that runs this. `example-packed.mjs --runtimes` runs it under Bun, which
 * answers `import 'undici'` itself and would drop the check without an error.
 */
import { createServer } from 'node:http';
import { hostname } from 'node:os';

import { Effect, Layer } from 'effect';
import { Sessions } from '@texra-ai/worldline';
import { web } from '@texra-ai/worldline/builtins';

import { EXAMPLE_CLIENT, makeExampleWorkspace } from './_support.ts';

// A proxy would resolve the name in the tool's place.
process.env.no_proxy = '*';

let reached = 0;
const server = createServer((_, response) => {
  reached += 1;
  response.end('A page only this machine should see.');
});
await new Promise<void>((resolve) => server.listen(0, resolve));
const address = server.address();
if (address === null || typeof address === 'string')
  throw new Error('The server has no port.');

const { platform, route } = await makeExampleWorkspace([
  {
    toolCalls: [
      {
        name: 'web_fetch',
        input: { url: `http://${hostname()}:${address.port}/` },
      },
    ],
  },
  { expect: 'private network addresses', text: 'It was refused.' },
]);
const { outcome } = await Effect.runPromise(
  Effect.gen(function* () {
    const session = yield* (yield* Sessions).open(platform.roots);
    const run = yield* session.start({
      label: 'reader',
      system: 'Answer in one sentence.',
      tools: ['web_fetch'],
      instruction: 'Read the page.',
      model: route.model,
    });
    return yield* run.result;
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Sessions.layer({
        platform,
        plugins: [web],
        client: EXAMPLE_CLIENT,
      }).pipe(Layer.provideMerge(route.transport)),
    ),
  ),
);
server.close();
if (outcome !== 'completed' || reached !== 0)
  throw new Error(`web_fetch reached a private address (${reached} requests).`);
console.log('web_fetch refuses a private address');
