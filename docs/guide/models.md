# Models

Use any model from these providers. You choose one for each task, and helper agents
can use different ones.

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

The model list changes often, so it is in the app and not on this page. The model
picker shows each model's context window and price. In a terminal, run
`texra models list`.

Anthropic keeps Opus 5.6 requests for 30 days. If your organization uses zero data
retention, it refuses them, so choose Opus 5.5 or Sonnet 5.6.

## Add a key

Open **Settings → Models → API keys**, find your provider and select **Set API key**.
You can also put the key in a `.env` file in your project or in your shell:

```bash
ANTHROPIC_API_KEY=...
OPENAI_API_KEY=...
```

Saved keys are stored in `~/.texra/secrets/`, which only your user account can read.
The desktop app, VS Code and the terminal share them.

Moonshot, DashScope, MiniMax and GLM have separate keys for China and for other
countries. If a key is rejected, check the region switch in that provider's row.

## Use a subscription

Under **Settings → Models → Subscriptions**:

- **ChatGPT or Grok:** sign in. In a terminal, run `texra auth chatgpt login` or
  `texra auth grok login`. The plan then pays for the models it includes, even if you
  also have a key. To pay with the key, turn on **Use an API key instead**.
- **Kimi Code or GLM Coding Plan:** enter the plan's key under **Coding plans**.

You can add more than one account to a plan. New tasks use the one marked **In use**.
TeXRA does not switch accounts for you when one reaches its limit.

## Choose a model for a task

No single model does everything best. As of December 2026, we use GPT for mathematics and Gemini for
writing. Ask the assistant to give each part of a task to the model that does it best,
and try new models on your own work as they come out.

Pick it in the composer. In a terminal, add `--model`:

```bash
texra chat --model openai/gpt-6.2-sol
```

A model is written `provider/model`. Add `@` and an effort level to choose how much it
reasons, for example `deepseek/deepseek-flash@high`. The levels depend on the model.
`@none` turns thinking off where the model allows it.

During a conversation you can change to another model from the same provider. To use a
different provider, start a new task.

To set the terminal's default for one project, add it to `.texra/config.json`:

```json
{ "texra.model": "openai/gpt-6.2-sol" }
```

## Choose which models appear

Turn models on or off under **Settings → Models → Models**. The same page sets the
helper model, a small model TeXRA uses for short background jobs.
