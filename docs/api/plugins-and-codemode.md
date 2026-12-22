# Tools, plugins and scripts

Give agents your own tools, and let them write scripts that start other agents.

## Write a tool {#writing-custom-tools-definetool}

```ts
import { Effect, Schema } from 'effect';
import { definePlugin, defineTool } from '@texra-ai/worldline/plugins';

const isPrime = defineTool({
  name: 'is_prime',
  description: 'Say whether a whole number is prime.',
  lane: 'parallel',
  schema: Schema.Struct({ n: Schema.Int }),
  execute: ({ n }) =>
    Effect.sync(() => {
      for (let d = 2; d * d <= n; d += 1) {
        if (n % d === 0) return `No: ${n} = ${d} × ${n / d}.`;
      }
      return n > 1 ? 'Yes.' : 'No.';
    }),
});

export const numberTools = definePlugin({
  id: 'number-tools',
  tools: [isPrime],
});
```

Add it, and name it when you start a run:

```ts
Sessions.layer({
  platform,
  plugins: [...harnessBuiltins, numberTools],
  client: { name: 'My app', id: 'my-app' },
});

session.start({
  tools: ['is_prime'],
  // …
});
```

The model reads the text you return.

## Let agents write scripts {#codemode-script-and-tool-discovery}

Give an agent the `script` tool. It writes JavaScript like this:

```js
const claim = 'n² + n + 41 is prime for every n';

const [proof, search] = await Promise.all([
  subagent(`Prove or refute: ${claim}.`, {
    label: 'proof',
    system: 'Check every step.',
  }),
  subagent(`Look for a counterexample: ${claim}.`, {
    label: 'search',
    system: 'Compute. Do not guess.',
    tools: ['bash'],
  }),
]);
return { proof, search };
```

Only what the script returns goes back into the conversation:

<div class="sheet pad"><ContextFigure /></div>

## What comes built in {#built-in-plugins-harnessbuiltins}

| Plugin           | Tools                                                          |
| ---------------- | -------------------------------------------------------------- |
| `codemode`       | `script`, `self`, `context`                                    |
| `multiAgent`     | `subagent`, `program`, `task`                                  |
| `fileOps`        | `read_file`, `edit_file`, `write_file`, `glob`, `grep`, `bash` |
| `web`            | `web_search`, `web_fetch`                                      |
| `goal`           | `plan`                                                         |
| `memoryWorkflow` | `executions`, `wake`, `resources`, `plugin_manager`            |

`harnessBuiltins` holds all six. Leave out the ones you do not want.

## More

- Complete programs: [tools and plugins](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/03-custom-tools-and-plugins.ts), [scripts](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/07-programmed-path.ts), [goals](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/09-goal-strategies.ts)
- [Everything a tool can do](./harness/plugins#toolcontext)
- [Everything a plugin can add](./harness/plugins#plugindefinition)
