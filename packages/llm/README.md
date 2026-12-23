<div align="center">

# `@texra-ai/llm`

**Call models from ten providers through one interface.**

[![npm](https://img.shields.io/npm/v/@texra-ai/llm?label=npm&color=6F387A&logo=npm&logoColor=white)](https://www.npmjs.com/package/@texra-ai/llm)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-6F387A?style=flat)](./LICENSE.txt)

[Guide](https://texra.ai/api/model-layer) · [Reference](https://texra.ai/api/llm/) · [Worldline, for agents](https://texra.ai/worldline)

</div>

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

Every failure is a [`ModelError`](https://texra.ai/api/llm/#modelerror). This package leaves retries to you. It sends a turn again only when the provider turned it away before a model ran: once with a renewed subscription token, or with the whole conversation when Anthropic does not continue its stored thread.

## More

- It works with OpenAI, Anthropic, Google, DeepSeek, xAI, Moonshot, Alibaba, Zhipu, MiniMax and Meta, and with your own endpoint.
- ChatGPT and Grok subscriptions: [`SubscriptionAccounts`](https://texra.ai/api/llm/node)
- All models and prices: [llm-zoo](https://github.com/texra-ai/llm-zoo)
- For agents, tools and saved conversations: [Worldline](https://texra.ai/worldline)

It is version 0.x, so the API can still change. It needs Node.js 22.22.2 or later in 22.x, or 24.15 or later, and ES modules.

## Help

Open an issue on [GitHub](https://github.com/LionSR/TeXRA/issues) or write to [contact@texra.ai](mailto:contact@texra.ai).

Licensed under [Apache-2.0](./LICENSE.txt).
