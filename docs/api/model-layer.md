# Models

Call models from ten providers through one interface, with or without agents.

<MakerLogos row />

```bash
npm install @texra-ai/llm effect
```

## Ask a question

```ts
import { Effect } from 'effect';
import {
  completedTurn,
  decideModelRoute,
  OWN_KEY_ROUTE_FACTS,
  selectModel,
} from '@texra-ai/llm';
import { bindModel } from '@texra-ai/llm/node';

const selected = selectModel('anthropic/claude-sonnet-5-6');
if (!selected) throw new Error('Unknown model.');

const route = decideModelRoute(selected.config, OWN_KEY_ROUTE_FACTS);
if (route.kind !== 'api-key') throw new Error('This needs an API key.');

const program = Effect.gen(function* () {
  const { model } = yield* bindModel({
    model: selected.config,
    route,
    bearer: process.env.ANTHROPIC_API_KEY ?? '',
    client: { name: 'My app', id: 'my-app' },
  });
  const turn = yield* model.prepareTurn({
    messages: [
      { role: 'user', content: [{ kind: 'text', text: 'Is 1681 prime?' }] },
    ],
  });
  if (turn.mode !== 'foreground') throw new Error('No direct answer.');
  return yield* completedTurn(model.streamTurn(turn));
}).pipe(Effect.scoped);

const { content } = await Effect.runPromise(program);
console.log(content);
```

For another model, change the name and the key.

## Handle a failure

```ts
program.pipe(
  Effect.catchTag('ModelError', (error) =>
    // For example: 'authentication', true or false, 2000.
    Effect.logError(error.kind, error.retryable, error.retryAfterMs),
  ),
);
```

Every failure is a [`ModelError`](./llm/#modelerror). This package leaves retries to you. It sends a turn again only when the provider turned it away before a model ran: once with a renewed subscription token, or with the whole conversation when Anthropic does not continue its stored thread.

## More

- A complete program that needs no key: [one turn](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/01-llm-turn.ts)
- [Files, background jobs and prices](./llm/)
- [ChatGPT and Grok subscriptions](./llm/node)
- [All models](https://github.com/texra-ai/llm-zoo)
