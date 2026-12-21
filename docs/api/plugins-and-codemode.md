# Tools, plugins and scripts

Give agents your own tools, and let them write scripts that start other agents. The built-in tools are plugins too, so you can replace any of them.

File operations, shell execution, web search, run history, goal loops, multi-agent delegation, and QuickJS orchestration are implemented as plugins in [`@texra-ai/worldline/builtins`](./harness/builtins); custom plugins are built with [`@texra-ai/worldline/plugins`](./harness/plugins).

## Writing custom tools (`defineTool`)

Use [`defineTool`](./harness/plugins#definetool) to declare a tool's Effect Schema, concurrency lane, and execution body (see [`03-custom-tools-and-plugins.ts`](https://github.com/LionSR/TeXRA/blob/main/packages/harness/example/03-custom-tools-and-plugins.ts)):

```ts
import { Effect, Schema } from 'effect';
import { defineTool } from '@texra-ai/worldline/plugins';
import { executed, nullishWithDefault } from '@texra-ai/worldline/plugins';

export const countEquationsTool = defineTool({
  name: 'count_equations',
  description: 'Count display equations in a LaTeX snippet.',
  lane: 'parallel',
  schema: Schema.Struct({
    tex: Schema.String.annotate({ description: 'LaTeX source snippet.' }),
    includeUnnumbered: nullishWithDefault(
      Schema.Boolean,
      true,
      'Whether to count $$...$$ and \\[...\\] blocks.',
    ),
  }),
  execute: ({ tex, includeUnnumbered }) =>
    Effect.sync(() => {
      const numbered = [...tex.matchAll(/\\begin\{(equation|align|gather)\}/g)]
        .length;
      const unnumbered = includeUnnumbered
        ? [...tex.matchAll(/(\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\])/g)].length
        : 0;
      const total = numbered + unnumbered;
      return executed(
        JSON.stringify({ numbered, unnumbered, total }),
        `Counted ${total} equation(s)`,
      );
    }),
});
```

`execute` returns either a plain text string for the model (`Effect.succeed(text)`) or a `ToolResult` via [`executed(output, summary)`](./harness/plugins#executed) when providing a display summary. Failing with an `Error` returns its message to the model as the tool error.

### Tool options

- **Optional parameters (`nullishWithDefault`)**: OpenAI-compatible structured output APIs require optional tool fields to accept `null` as well as `undefined`. Use [`nullishWithDefault(schema, fallback, description)`](./harness/plugins#nullishwithdefault) or `Schema.optional(Schema.NullOr(S))`.
- **`lane`**:
  - `'parallel'`: side-effect-free and approval-free; contiguous calls of one response or one script run concurrently within the parallel window.
  - `'barrier'` (default): waits for earlier calls in the batch to finish and blocks subsequent calls until it finishes.
  - `'own'`: in a script, its calls neither wait for earlier calls nor block later ones, and the tool bounds how many of its own calls run at once (`subagent`); a response's call of it is a barrier.
- **After a crash**: a call the process died in after its `tool.intent` and before its `tool.result` is never run again by recovery, whatever the tool: it settles as outcome unknown, as Codex and opencode settle an interrupted call, and the model decides whether to call it again.
- **`command` and `requiresApproval`**: declaring `command: { text }` (the command the approval prompt shows, from the decoded input; `grant: 'bash'` lets the run's command grant answer it) or `requiresApproval: true` asks for approval before `tool.intent` commits and before `execute` runs. A tool that creates its own interactive request inside `execute` (such as a diff review or user question) declares `requiresApproval: 'inBody'`.

Pass run-scoped tools directly to `session.start({ runTools: [countEquationsTool], ... })` (and pass the same `runTools` array to `session.resume`), or register them process-wide in a plugin with [`definePlugin`](./harness/plugins#defineplugin).

## Codemode (`script`) and tool discovery

The [`codemode`](./harness/builtins#codemode) plugin exposes the `script` tool, which executes an `async` JavaScript body inside a QuickJS worker thread:

```js
const matches = await tools.grep({ pattern: 'Theorem 3', path: 'sections/' });
const [proofCheck, proseReview] = await Promise.all([
  subagent('Check every step of the proof of Theorem 3.', {
    label: 'proof-check',
    system: 'Verify each mathematical step and report any gaps.',
    tools: ['read_file', 'grep'],
  }),
  subagent(
    'Tighten the exposition around Theorem 3 without changing the math.',
    {
      label: 'prose-review',
      system:
        'Suggest concise wording improvements while preserving all claims.',
      tools: ['read_file'],
    },
  ),
]);
return { matches: matches.output, proofCheck, proseReview };
```

- **Standard tool pipeline per nested call**: every `await tools.<name>(...)` or `await subagent(...)` inside `script` goes through the same schema validation, workspace path guard, approval prompt, `tool.intent`, and `tool.result` rows as a direct model tool call.
- **Crashes**: a script is not run again after a crash. On `session.resume(runId)`, a `script` call the dead process cut short settles as outcome unknown, as an interrupted call does in Codex and opencode; the calls it finished keep their results, the ones it left running settle the same way, and the model decides what to run again.
- **On-demand tool discovery**: scripts can search the pinned tool catalog with `searchTools(query)` and inspect a tool's parameter schema with `describeTool(name)`.

## Packaging plugins (`definePlugin`)

```ts
import { definePlugin } from '@texra-ai/worldline/plugins';

export const latexMetricsPlugin = definePlugin({
  id: 'latex-metrics',
  toggle: 'on',
  tools: [countEquationsTool],
});
```

A [`PluginDefinition`](./harness/plugins#plugindefinition) can declare:

- **`id`**: stable lowercase identifier (`[a-z0-9-]+`), persisted in settings and `tools.offered` rows.
- **`tools`**: list of `ITool` values, registered by each tool's `definition.name`. Every tool name is unique across the process's [`ToolRegistry`](./harness/plugins#toolregistry).
- **`availability` and `toggle`**: `availability` ([`ToolAvailabilityChecks`](./harness/plugins#toolavailabilitychecks)) probes external dependencies, and missing dependencies withhold the plugin's tools; a plugin without it is always available. `toggle: 'on' | 'off'` creates a user setting switch seeded on first install.
- **`injectedWhen`**: maps tool names to a boolean setting row (or `true`) to inject those tools into every tool-using agent while the plugin is enabled.
- **`processLayer` and `sessionLayer`**: lazy Effect `Layer`s ([`ProcessPluginLayer`](./harness/plugins#processpluginlayer), [`SessionPluginLayer`](./harness/plugins#sessionpluginlayer)) kept active while the plugin is enabled or pinned by an in-flight step. Background work that outlives a step retains the session layer using [`PluginHold`](./harness/plugins#pluginhold).
- **`prompt`**: [`PromptSection`](./harness/plugins#promptsection) appended to the system prompt while active.
- **`factKinds`** and **`retiredFactKinds`** declare [`FactKind`](./harness/plugins#factkind) schemas for versioned `plugin.fact` rows and name the kinds the plugin no longer reads. `RunView.facts` shows the latest values. A fork copies each registered kind's value at the selected turn if the plugin can read it. An unreadable version leaves that kind out of the fork, even when an older value would decode.
- **`scriptModules`** and **`requires`**: script module sources a `script` imports as `builtIn:<name>`, and the ids of the plugins this one depends on.
- **`programs`**: `scriptModules` that can be invoked by name ([`Program`](./harness/plugins#program)): each runs with `script.kind: 'program'`, importing the module and invoking its default export with the launch arguments, instruction, and files.
- **`externalAgents`** lets a listed plugin run tasks on an external agent. Use a unique, nonempty name without a colon. The task records `<plugin id>:<name>` so later turns stay with the same plugin.

An availability `check(inputs)` returns `{ available, statusLabel?, statusDetail? }` for the current workspace. The check handles failures in optional detail lookups by logging the error and preserving any previously established availability result, while the harness manages the overall timeout, caching, and refresh lifecycle.

### Runtime services inside a tool body

Inside `execute`, yield services from [`@texra-ai/worldline/plugins`](./harness/plugins):

- **[`ToolContext`](./harness/plugins#toolcontext)** identifies the call (`callId`) and its run (`runId`). Use `env` for the workspace and working directories, `runScope` for resources shared by the run, `askUser` for questions, and `emit` for transient card output. Check `canReceiveReplies` before starting work that returns its result in a later turn.
- Use `command` on a tool to let the runtime approve its final input. Only tools that run a shell command should declare `grant: 'bash'`. Other command prompts require their own approval or a grant for delegated work. For a question, use `yield* askUser({ questions })`. A grant cannot supply a person's answer.
- **[`launchProcessChild`](./harness/plugins#launchprocesschild)** starts a process under the calling tool's card and returns the child's run id. Read `yield* autoApproved` when choosing the child's permissions. The runtime delivers its report to the parent. User messages and record reads belong to the host's session.
- **[`resolveToolPath`](./harness/plugins#resolvetoolpath)**: resolve a path against the call's workspace root and reject parent-traversal escapes.
- **[`requestToolEditApproval`](./harness/plugins#requesttooleditapproval)** and **[`approvedWriteConflict`](./harness/plugins#approvedwriteconflict)**: open a `toolEdit` diff-approval request, await the user's decision (including manual edits in the diff view), and detect three-way write conflicts.

## Plugin switches and active steps

Follow [`ToolCatalog.enabled`](./harness/plugins#toolcatalogshape) for the current listed plugins and changes to their switches. The desktop and extension use it to update the agent menu even when no task is running. An active step keeps its plugins until it finishes. The next step reads the switches again and records any change to the offered tools, skills, prompt context or script modules in `tools.offered` before calling the model.

An installed plugin's native `harness.mjs` loads once per process. Restart the process to change which native entries are loaded. The native entry's `provides` header cannot declare external agents.

## Built-in plugins (`harnessBuiltins`)

Pass [`harnessBuiltins`](./harness/builtins#harnessbuiltins) (or a subset) plus your own plugins to `Sessions.layer({ platform, plugins, client })`:

| Export                                                | Plugin ID           | Contributions                                                                                                                                                                                                                       |
| ----------------------------------------------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`codemode`](./harness/builtins#codemode)             | `'codemode'`        | `script` (sandboxed QuickJS execution), `self()` (a script's call that runs the current agent again as a child), and `context` (reads and edits the run's own model view); a script also has `searchTools` / `describeTool`.        |
| [`fileOps`](./harness/builtins#fileops)               | `'file-ops'`        | `read_file`, `edit_file`, `write_file`, `glob`, `grep`, and `bash`.                                                                                                                                                                 |
| [`multiAgent`](./harness/builtins#multiagent)         | `'multi-agent'`     | `subagent` for awaited or background child runs, `program` for a registered program, and `task` for a new top-level run.                                                                                                            |
| [`web`](./harness/builtins#web)                       | `'web'`             | Local `web_search` and `web_fetch` tools.                                                                                                                                                                                           |
| [`memoryWorkflow`](./harness/builtins#memoryworkflow) | `'memory-workflow'` | `executions` (past and running runs), `wake` (continue this run at a later time), `plugin_manager`, and `resources` (time, models, quotas, spend). An agent's memory is no tool: its notes are files its file tools read and write. |
| [`goal`](./harness/builtins#goal)                     | `'goal'`            | `plan` tool and the default goal strategy, the script module `builtIn:goal` (requires `codemode`).                                                                                                                                  |
