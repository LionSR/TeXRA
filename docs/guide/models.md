# Models

Connect every plan and key you have. One task can then use all of them, each for the part it does best.

<AppShot name="subscriptions" :beats="1" :width="900" :height="872" alt="The Models page in Settings: ChatGPT and Grok subscriptions in use, with how much of ChatGPT is left, and Claude Code signed in with its own plan." />

## Connect your subscriptions {#connect-a-provider}

Open **Settings → Models → Subscriptions**.

| You pay for     | Do this                                                                |
| --------------- | ---------------------------------------------------------------------- |
| ChatGPT         | Sign in, or run `texra auth chatgpt login`                             |
| Grok            | Sign in, or run `texra auth grok login`                                |
| Claude          | Turn on [Claude Code](./agents.md#coding-agents), with its own sign-in |
| Google AI       | Turn on [Antigravity](./agents.md#coding-agents), with its own sign-in |
| Kimi Code       | Enter the plan's key under **Coding plans**                            |
| GLM Coding Plan | Enter the plan's key, then turn on **Use GLM Coding Plan**             |

Codex can also work under your ChatGPT plan, as [an agent of its own](./agents.md#coding-agents).

## Add API keys

Add a key under **Settings → Models → API keys**, or in the project's [`.env` file](./installation.md#setting-up-api-keys). TeXRA takes keys from Anthropic, OpenAI, Google, xAI, DeepSeek, Moonshot, DashScope, GLM, MiniMax and Meta. A MiniMax Coding Plan key goes in as the MiniMax key, and a GLM key is under **Subscriptions**.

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

## When a plan reaches its limit {#limits}

The task waits and continues by itself after the limit resets, on the same plan. If TeXRA sees the same account's quota come back sooner, it continues then. The end of the conversation shows the time.

- **To go on sooner,** turn on **Use an API key instead** in **Settings → Models → Subscriptions**, then choose **Try again**.
- **If TeXRA is closed at that time,** you have switched model or account, or the provider does not say when the limit resets, choose **Try again** yourself.
- **To wait for you every time,** turn off **Continue when a usage limit resets** under **Settings → Agents → Advanced**.

## Details

- **Which plan pays:** a ChatGPT or Grok plan pays for the models it includes, even if you also have a key. To pay with the key, turn on **Use an API key instead**.
- **Several accounts:** new tasks use the one marked **In use**. TeXRA does not switch when it reaches its limit.
- **Grok sign-in** goes through xAI's public Grok CLI login, which xAI may change or withdraw. If it stops working, use an API key.
- **China and international keys:** Moonshot, DashScope and MiniMax issue separate keys. If a key is rejected, check the region switch in that provider's row.
- **Zero data retention:** Anthropic keeps Opus 5.6 requests for 30 days and refuses them from organizations with zero data retention. Use Opus 5.5 or Sonnet 5.6 there.
- **Shorter picker:** turn models on or off under **Settings → Models → Models**. The same page sets the helper model, a small one for short background jobs.
- **Default in the terminal:** add `{ "texra.model": "openai/gpt-6.2-sol" }` to `.texra/config.json`.

**Next:** [put several models on one problem](./agents.md).
