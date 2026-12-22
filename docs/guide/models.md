# Models

Connect every plan and key you have. One task can then use all of them, each for the part it does best.

<AppShot name="subscriptions" :beats="1" :width="900" :height="470" alt="The Models page in Settings, with a ChatGPT subscription in use and how much of it is left." />

## Connect a provider

Open **Settings → Models**.

- **You have a subscription:** sign in to ChatGPT or Grok under **Subscriptions**, or enter your Kimi Code or GLM key under **Coding plans**. In a terminal, run `texra auth chatgpt login` or `texra auth grok login`.
- **You have an API key:** add it under **API keys**, or put it in the project's [`.env` file](./installation.md#setting-up-api-keys).

| Provider  | API key | Subscription    |
| --------- | :-----: | --------------- |
| Anthropic |   Yes   |                 |
| OpenAI    |   Yes   | ChatGPT         |
| Google    |   Yes   |                 |
| xAI       |   Yes   | Grok            |
| DeepSeek  |   Yes   |                 |
| Moonshot  |   Yes   | Kimi Code       |
| DashScope |   Yes   |                 |
| GLM       |   Yes   | GLM Coding Plan |
| MiniMax   |   Yes   | Coding Plan     |
| Meta      |   Yes   |                 |

You can also use your Codex, Claude Code or Antigravity sign-in through [their own apps](./agents.md#coding-agents).

## Choose a model

Pick one under the message box. The picker shows each model's context window and price. In a terminal:

```bash
texra models list
texra chat --model openai/gpt-6.2-sol
```

No model is best at everything. As of December 2026, we use GPT for mathematics and Gemini for writing. You can say so in the task:

```text
Use GPT for the proofs and Grok to look for counterexamples. Have Claude Code run the numerics, and Gemini write it up.
```

Each agent is paid for by its own plan or key.

Add `@` and a level to set how much a model reasons, for example `deepseek/deepseek-flash@high`. The levels depend on the model, and `@none` turns reasoning off where that is possible.

In a conversation, you can switch to another model from the same provider. For a different provider, start a new task.

## Details

- **Which plan pays:** a ChatGPT or Grok plan pays for the models it includes, even if you also have a key. To pay with the key, turn on **Use an API key instead**.
- **Several accounts:** new tasks use the one marked **In use**. TeXRA does not switch when it reaches its limit.
- **China and international keys:** Moonshot, DashScope, MiniMax and GLM issue separate keys. If a key is rejected, check the region switch in that provider's row.
- **Zero data retention:** Anthropic keeps Opus 5.6 requests for 30 days and refuses them from organizations with zero data retention. Use Opus 5.5 or Sonnet 5.6 there.
- **Shorter picker:** turn models on or off under **Settings → Models → Models**. The same page sets the helper model, a small one for short background jobs.
- **Default in the terminal:** add `{ "texra.model": "openai/gpt-6.2-sol" }` to `.texra/config.json`.

**Next:** [put several models on one problem](./agents.md).
