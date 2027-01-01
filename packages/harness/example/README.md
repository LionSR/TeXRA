# Examples

Sixteen complete programs you can run without an API key. Each one gets its model answers from a script, so it costs nothing and gives the same result every time.

```bash
git clone https://github.com/LionSR/TeXRA.git && cd TeXRA
corepack pnpm install
corepack pnpm --filter @texra-ai/worldline run example:packed
```

This runs every example but `16`; add `--runtimes` to run them again under Bun, and `16` in Cloudflare's `workerd`. To use one in your own project, copy the file and replace `makeExampleWorkspace` with your own [`nodePlatform`](https://texra.ai/api/).

| I want to                                  | Read                                                                   |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| Call a model without an agent              | [`01-llm-turn.ts`](./01-llm-turn.ts)                                   |
| Start an agent and print its answer        | [`02-session-and-events.ts`](./02-session-and-events.ts)               |
| Give it my own tool                        | [`03-custom-tools-and-plugins.ts`](./03-custom-tools-and-plugins.ts)   |
| Approve what it does and send it a message | [`04-approvals-and-requests.ts`](./04-approvals-and-requests.ts)       |
| Continue a saved run, or fork it           | [`05-durable-resume-and-fork.ts`](./05-durable-resume-and-fork.ts)     |
| Show a conversation                        | [`06-views-and-transcript.ts`](./06-views-and-transcript.ts)           |
| Let an agent start agents from a script    | [`07-programmed-path.ts`](./07-programmed-path.ts)                     |
| See what survives a real crash             | [`08-crash-and-resume.ts`](./08-crash-and-resume.ts)                   |
| Use a plugin from an npm package           | [`10-external-plugin.ts`](./10-external-plugin.ts)                     |
| Resume from two places at once             | [`11-resume-ownership.ts`](./11-resume-ownership.ts)                   |
| Change the model of a run, or shorten it   | [`12-controls-on-a-resumed-run.ts`](./12-controls-on-a-resumed-run.ts) |
| Handle a request the provider refuses      | [`13-failed-turn.ts`](./13-failed-turn.ts)                             |
| Let an agent edit its own context          | [`14-context-edit.ts`](./14-context-edit.ts)                           |
| Keep the stores somewhere else             | [`15-store-drivers.ts`](./15-store-drivers.ts)                         |
| Run it in a Cloudflare Durable Object      | [`16-durable-object.ts`](./16-durable-object.ts)                       |
| Keep a project in a container              | [`17-project-machine.ts`](./17-project-machine.ts)                     |

To run `02` to `14` against a real model, set `TEXRA_EXAMPLE_MODEL`, for example to `anthropic/claude-sonnet-5-6`, and that provider's key. This costs money, and the checks on exact replies then fail.

The rest of this page is for people who work on Worldline.

## Real-model acceptance

`acceptance.ts` is the harness's acceptance against a real model. Nothing in it hands the model a script: each scenario states a task in plain words, the model reads the tool descriptions and writes the programs itself, and the checks read only outcomes, calls, child runs, facts and artifacts, never exact text or request counts, so they hold for any competent model.

| Scenario       | What the model does, and what is checked                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `codemode`     | A run written inline (its system text and tools): a script that outlines `draft.tex` through a plugin's script module, runs two `self()` review rounds (the second chosen from the first's structured verdict) and counts its finished children with `executions` SQL over `runs`. Checks the calls, two completed children each ending with a structured verdict that names a section, every section title in the return and the SQL count against the view. |
| `plugin`       | The `acme-notes` package's tool and module under the embedder's own run, written inline: a script over `builtIn:notes`. Checks the import, the `note_add` calls, both notes as version-1 facts of the plugin, and the return.                                                                                                                                                                                                                                 |
| `crash-resume` | A second process runs a script that waits on a sign-off tool after its first `self()` round and is killed with SIGKILL once that child's result is committed; this process resumes the run. Checks that exactly one round was committed before the kill and did not run again, a second round completed after the resume, and the script finished from its saved source.                                                                                      |

It packs and installs like the ladder, then runs `acceptance.ts` instead of `npm start`. It needs a route and that provider's key; a route without its key is recorded as skipped and sends nothing. It spends money, so it runs only by hand, never in CI:

```bash
TEXRA_EXAMPLE_MODEL=deepseek/deepseek-flash \
  corepack pnpm --filter @texra-ai/worldline run example:acceptance
TEXRA_EXAMPLE_MODEL=anthropic/claude-haiku-5-5 \
  corepack pnpm --filter @texra-ai/worldline run example:acceptance
```

Each run writes its evidence (`_evidence.ts`) to a new directory, `.agents/docs/evidence/<date>-harness-real-model/<provider>-<model>-<HHMM>/` (`TEXRA_ACCEPTANCE_OUT` names another): `summary.md` and `run.json` (route, model, harness version and commit, each scenario's result, failed checks, tokens and the spend the runs report), and per scenario `config.json`, `scripts/` (every program the model wrote), `conversation.json`, `children.json`, `runs.json`, `calls.json` (each tool call with how it ended), `outputs/` (script returns, run end, reply, facts) and `result.json`. Each scenario's session database is copied to `store/`, which git ignores.

## How `scripts/example-packed.mjs` runs

1. Copies `package.json`, `tsconfig.json`, `wrangler.jsonc`, the examples and the files they share (`_*.ts`, `_workerd.mjs`, `acceptance.ts`) into a temporary directory outside the repository.
2. Packs `@texra-ai/llm` and `@texra-ai/worldline` into that directory as `llm.tgz` and `harness.tgz` (`scripts/pack-sdk.mjs`; a release passes the pair it is about to publish instead), and `npm pack acme-notes/` as `acme-notes.tgz`.
3. Runs `npm install --no-audit --no-fund` (plain `node_modules`, no workspace lockfile).
4. Runs `tsc -p` with `strict: true`, `moduleResolution: "nodenext"`, and `skipLibCheck: false`.
5. Runs `npm start` (executing every example but `16` in order), or with `--acceptance` `node acceptance.ts`. With `--runtimes` it then installs Bun and wrangler into that directory, runs the same examples and `_web-fetch.ts` under Bun, and `16` in `workerd`. It removes the temporary directory on success.

The repository's `npm run typecheck` also checks these files against the declarations the build writes, so a change that breaks an example fails before a push.
