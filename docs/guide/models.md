<script setup>
import ModelPickerHero from '../.vitepress/components/ModelPickerHero.vue';
import ModelChoiceMatrix from '../.vitepress/components/ModelChoiceMatrix.vue';
import CliModelsHero from '../.vitepress/components/CliModelsHero.vue';
</script>

# AI models

TeXRA connects directly to models from Anthropic, OpenAI, Google, DeepSeek, Moonshot, DashScope, MiniMax, GLM, Meta, and xAI. Pick a model from the dropdown menu in the TeXRA UI or pass `--model` in the CLI; hover over any option in the picker to see its context window and token pricing.

<ModelPickerHero />

<p class="hero-caption">The model picker: one entry per model, identified by its model reference, with a <code>T</code> badge on reasoning-capable models and a hover popover showing context window and per-1M token pricing.</p>

**Model references.** A model is named `provider/id`, where `id` is the provider's own API model ID: `anthropic/claude-opus-5-6`, `openai/gpt-6.1-sol`. Wherever you type a model (`--model` or `.texra/config.json`), you can add:

- `@effort` to set the reasoning effort: `@low`, `@medium`, `@high`, `@xhigh`, or `@max` (for example `anthropic/claude-opus-5-6@high`); a few models, such as Muse Spark, also accept `@minimal`
- `@none` to turn thinking off, on models that allow it (for example `deepseek/deepseek-v4-pro@none`)
- `+persistent` for GPT-6.3 Astra with a ChatGPT subscription or an OpenAI API key. Omit `@effort`.
- `+pro` to run an OpenAI model in pro reasoning mode (for example `openai/gpt-6.1-sol+pro`)

Thinking and non-thinking variants of a model share a single entry. Outside persistent mode, when no `@effort` suffix is given, TeXRA uses the last effort level selected for that model in the model picker, defaulting to **medium**. Effort levels are saved per model, so returning to a model restores its last-used level. If a model does not support the requested level, TeXRA uses the nearest supported level (rounding up on a tie, so `medium` on a model offering only `low`, `high`, and `max` runs at `high`) and records the adjustment in the run log. The CLI's `--model` flag and `texra models show` also accept a bare API ID or label when unambiguous (`claude-opus-5-6`, `Opus 5.6`, or `opus56`), whereas `.texra/config.json` requires the full `provider/id` reference.

## Anthropic models

| Model                         | Use Case                                         | Cost | Speed  |
| :---------------------------- | :----------------------------------------------- | :--- | :----- |
| `anthropic/claude-fable-5-2`  | Newest flagship, 1M context, adaptive thinking   | $$$$ | Slow   |
| `anthropic/claude-fable-5-1`  | Previous flagship, 1M context, adaptive thinking | $$$$ | Slow   |
| `anthropic/claude-opus-5-6`   | Long-running agentic work                        | $$$  | Medium |
| `anthropic/claude-sonnet-5-6` | General-purpose, always-on adaptive thinking     | $$$  | Medium |
| `anthropic/claude-opus-5-5`   | Previous Opus; works with zero data retention    | $$$  | Medium |
| `anthropic/claude-sonnet-5-5` | Previous Sonnet                                  | $$$  | Medium |
| `anthropic/claude-haiku-5-5`  | Fast; `@none` for fastest responses              | $    | Fast   |

Fable 5.2, Fable 5.1, Opus 5.6, Sonnet 5.6, Opus 5.5, and Sonnet 5.5 (and the older Opus 4.6 through Opus 5, Sonnet 4.6, and Sonnet 5) include the full 1M context window at standard pricing, with no opt-in or
beta header required. Haiku 5.5 (`anthropic/claude-haiku-5-5`) also has a 1M context window, billed at $0.10 / $0.50 per 1M tokens up to 100K input tokens ($0.50 / $2.50 above 100K), with adaptive thinking on by default and `@none` to turn thinking off. Haiku 4.5, Opus 4.5, and Sonnet 4.5 use a 200K context window.

Claude Fable 5.2 (`anthropic/claude-fable-5-2`, $8 / $40 per 1M tokens) and Fable 5.1 (`anthropic/claude-fable-5-1`, $10 / $50) are Anthropic's most capable models. Thinking is always on (adaptive, with summarized reasoning), so they do not accept `@none`. Both support the full reasoning-effort range up to `@xhigh` and `@max`, and are eligible for context compaction in tool-use mode.

Claude Sonnet 5.6 (`anthropic/claude-sonnet-5-6`) costs $2 / $10 per 1M tokens with a 1M context window, the same as Sonnet 5.5. Thinking is always on (adaptive), so neither accepts `@none`.

Claude Opus 5.6 (`anthropic/claude-opus-5-6`) is built for long-running agentic coding and knowledge work at $4 / $20 per 1M tokens, the same as Opus 5.5. Like Fable, thinking is always on, and it accepts the full effort range up to `@max`. Anthropic requires 30-day data retention for Opus 5.6: if your organization uses zero data retention, its requests are refused, so choose Opus 5.5 or Sonnet 5.6.

TeXRA's reasoning-effort selector maps to Anthropic's effort levels automatically: select `anthropic/claude-opus-5-6` or `anthropic/claude-fable-5-2` with Extra High (`@xhigh`) or Max (`@max`) for complex agentic coding and long-horizon tasks. Opus and Fable read dense charts, diagrams, and screenshots more precisely than earlier models. TeXRA downscales images above `texra.maxImageDimension` (default 2000px) before sending, so raise that setting to send higher-resolution figures.

## OpenAI models

| Model                  | Use Case                           | Cost | Speed |
| :--------------------- | :--------------------------------- | :--- | :---- |
| `openai/gpt-6.3-astra` | Persistent reasoning and audio     | $$$$ | Fast  |
| `openai/gpt-6.2-astra` | Complex tasks, 1M context          | $$$$ | Fast  |
| `openai/gpt-6-astra`   | Flagship (API & Codex), 1M context | $$$$ | Fast  |
| `openai/gpt-6.2-sol`   | Agentic coding (default & Codex)   | $$$  | Fast  |
| `openai/gpt-6.1-sol`   | Previous Sol, 1M context           | $$$  | Fast  |
| `openai/gpt-6.1-terra` | Lower-cost reasoning               | $$   | Fast  |
| `openai/gpt-6-luna`    | Budget reasoning                   | $    | Fast  |

[GPT-6.3 Astra](https://developers.openai.com/api/docs/models/gpt-6.3-astra) (`openai/gpt-6.3-astra`) costs $8 per million input tokens and $40 per million output tokens at standard short-context rates. Choose `@low` through `@max` for fixed effort.

With an OpenAI API key, attach a WAV, MP3, M4A, Ogg or WebM audio (`.weba`) recording directly to a user message. TeXRA treats `.webm` as video. The SDK also accepts explicitly typed `audio/webm` input. [OpenAI limits](https://developers.openai.com/api/docs/guides/audio-understanding) each clip to 20 minutes and each inline data URL to 50 MiB. The 64 MiB decoded limit includes earlier audio still in context.

**Persistent reasoning (beta).** In the desktop app or VS Code, choose **GPT-6.3 Astra** in the composer, then reopen the model picker and select **Persistent (24h)**. In the terminal, choose it with `/model` or `/effort persistent`, or start a chat with `texra chat --model=openai/gpt-6.3-astra+persistent`. Selecting a fixed effort such as **High** switches back. Persistent mode leaves the saved effort for the model unchanged.

Persistent mode follows the selected billing method. It can use substantially more tokens.

- **ChatGPT subscription.** TeXRA sends instructions to keep working and verify the result, together with the current time and a deadline. The model can finish earlier. TeXRA checks the 24-hour limit before each new attempt. Time spent in tools or away from the app counts toward the limit. Resuming the same turn preserves its deadline.
- **OpenAI API key.** TeXRA uses [OpenAI's native persistent reasoning](https://developers.openai.com/api/docs/guides/persistent-reasoning) with a hosted clock. OpenAI manages the deadline.

In both cases local limits, approval rules and network timeouts still apply.

On the standard GPT-6 models at OpenAI's default API endpoint, TeXRA sends changes of effort as [configuration updates](https://developers.openai.com/api/docs/guides/reasoning#change-reasoning-mid-conversation). This keeps the original request setting and tool list stable when switching into or out of persistent mode on Astra. Pro mode, ChatGPT subscriptions and custom endpoints use the current setting on each request.

GPT-6.2 Astra (`openai/gpt-6.2-astra`, $8 / $40 per 1M tokens) and GPT-6 Astra (`openai/gpt-6-astra`, $10 / $50) are OpenAI's flagship models for complex end-to-end tasks; both support reasoning effort up to `@max`. GPT-6 Astra is also available in Codex for Pro, Enterprise, and Business Premium subscribers. Note the long-context pricing across the GPT-6 series: prompts above 272K input tokens bill at 2x input/cache and 1.5x output for the full request.

GPT-6.2 Sol (`openai/gpt-6.2-sol`, $2 / $10), GPT-6.1 Sol (`openai/gpt-6.1-sol`, $2 / $10), GPT-6.1 Terra (`openai/gpt-6.1-terra`, $1 / $5), and GPT-6 Luna (`openai/gpt-6-luna`, $0.10 / $0.50) provide faster, lower-cost tiers with reasoning effort up to `@max` and the same 272K long-context threshold. `openai/gpt-6.2-sol` is the default model in VS Code and the desktop app (the CLI defaults to `deepseek/deepseek-v4-pro`) and the default for the [Codex integration](./agent-integrations.md#openai-codex).

**Pro mode.** Add `+pro` to a supported GPT model (for example `openai/gpt-6.1-sol+pro`) to run it in the Responses API's pro reasoning mode, billed at standard token rates
rather than a premium tier, for complex planning and long-horizon tasks.

**Fast mode.** Turn on **Fast mode** under OpenAI in Settings → Models (or in `/config` in the CLI, or set `"texra.model.openaiFastTier": true` in the global `config.json`; a project's `.texra/config.json` cannot set it) to send OpenAI requests on OpenAI's fast service tier, for models that offer it. Responses return with lower latency at a higher per-token price (for example $4 / $20 per 1M tokens for GPT-6.1 Sol), and run costs use the fast-tier prices. See the [OpenAI API reference](https://developers.openai.com/api/docs) for
full capabilities.

## Google models

| Model                           | Use Case                                         | Cost | Speed  |
| :------------------------------ | :----------------------------------------------- | :--- | :----- |
| `google/gemini-4-neon`          | Fast Gemini 4 flagship, up to `@xhigh`, 1M ctx   | $$$  | Medium |
| `google/gemini-4-carbon`        | High-depth reasoning Gemini 4, 1M context        | $$$  | Medium |
| `google/gemini-4-hydrogen`      | General-purpose Gemini 4, up to `@xhigh`, 1M ctx | $$   | Fast   |
| `google/gemini-3.8-flash`       | Flash model with 1M context                      | $$   | Fast   |
| `google/gemini-3.5-flash-lite`  | Lightweight Flash, 1M context                    | $    | Fast   |
| `google/gemini-3.1-pro-preview` | Previous Pro with reasoning, 1M context          | $$$  | Medium |

The Gemini 4 family shares a 1M-token window across input, thinking, and output (up to 65,536 output tokens per response) with native vision, PDF, and audio support. Gemini 4 Neon ($3 / $15 per 1M tokens) and Gemini 4 Hydrogen ($1.50 / $7.50) support reasoning effort up to `@xhigh`. Gemini 4 Carbon ($4 / $20, with cached input at $0.20) supports `@low`, `@medium`, and `@high`. Google routes Gemini 4 Argon requests to Carbon from December 15, 2026. Caching is automatic, and Hydrogen is available on Google's Free tier. [Google pricing](https://aistudio.google.com/docs/pricing) · [Google model deprecations](https://aistudio.google.com/docs/deprecations#gemini-4-models)

## DeepSeek models

| Model                      | Use Case                          | Cost | Speed  |
| :------------------------- | :-------------------------------- | :--- | :----- |
| `deepseek/deepseek-flash`  | V4.1 Flash; `@none` for chat mode | $    | Medium |
| `deepseek/deepseek-v4-pro` | V4 Pro; `@none` for chat mode     | $    | Medium |

DeepSeek offers `low`, `high`, and `max` effort, so the medium default runs at `high`.

## Moonshot Kimi models

| Model                              | Use Case                                             | Cost | Speed  |
| :--------------------------------- | :--------------------------------------------------- | :--- | :----- |
| `moonshot/kimi-k3.1-pro`           | K3.1 Pro flagship, 1M context ($2 / $10)             | $$$  | Medium |
| `moonshot/kimi-k3.1-pro-highspeed` | K3.1 Pro at higher throughput, 1M context ($4 / $20) | $$$  | Fast   |
| `moonshot/kimi-k3`                 | K3 flagship, 1M context ($3 / $15)                   | $$$  | Medium |

Kimi Code plan keys (`KIMI_CODE_API_KEY`) can also use K3.1 Pro, K3.1 Pro Highspeed, `moonshot/kimi-for-coding`, and `moonshot/kimi-for-coding-highspeed`, subject to plan availability. [Kimi Code models](https://www.kimi.com/code/docs/en/kimi-code/models.html)

## DashScope Qwen models

| Model                     | Use Case                               | Cost | Speed  |
| :------------------------ | :------------------------------------- | :--- | :----- |
| `dashscope/qwen4-max`     | Qwen4 Max flagship, vision, 1M context | $$   | Medium |
| `dashscope/qwen4-35b-a3b` | Open-weight Qwen4, vision, 1M context  | $    | Fast   |
| `dashscope/qwen3.8-max`   | Qwen 3.8 Max, vision, 1M context       | $$   | Medium |
| `dashscope/qwen3.7-plus`  | Balanced Qwen 3.7, vision, 1M context  | $    | Medium |
| `dashscope/qwen3.8-flash` | Fast Qwen 3.8, vision, 1M context      | $    | Fast   |
| `dashscope/qwen-plus`     | Hybrid thinking, 1M context            | $    | Medium |

TeXRA does not send a reasoning-effort parameter to Qwen models: each model uses its default reasoning behavior, and any `@effort` suffix other than `@none` is rejected.
Qwen4 35B A3B pricing depends on the DashScope region. [Qwen4 35B A3B specifications and prices](https://help.aliyun.com/en/model-studio/qwen4-35b-a3b)

## MiniMax models

| Model                        | Use Case                                                                    | Cost | Speed  |
| :--------------------------- | :-------------------------------------------------------------------------- | :--- | :----- |
| `minimax/MiniMax-M4`         | Flagship with vision and configurable reasoning, 1M context ($0.80 / $3.10) | $$   | Medium |
| `minimax/MiniMax-M3.1-Flash` | Fast M3.1 Flash, 1M context ($0.15 / $0.60)                                 | $    | Fast   |
| `minimax/MiniMax-M3`         | Interleaved thinking, 1M context                                            | $    | Medium |

MiniMax uses interleaved thinking (chain-of-thought steps interspersed within responses). API keys are region-specific: international keys (api.minimax.io) and China keys (api.minimax.cn) are not interchangeable. Expand the MiniMax row in **Models → API keys** and toggle **MiniMax China region** (GLM, Kimi/Moonshot, and Qwen have matching toggles; GLM's and Kimi/Moonshot's are on by default).

- **International**: Get your API key at [platform.minimax.io](https://platform.minimax.io/)
- **China**: Get your API key at [platform.minimaxi.com](https://platform.minimaxi.com/)
- **Coding Plan**: MiniMax offers monthly subscription plans ($10/$20/$50/mo) as an alternative to pay-as-you-go. Coding Plan keys are **not interchangeable** with standard API keys; enter your Coding Plan key through **Set API key** as usual. [Subscribe to the MiniMax Coding Plan](https://platform.minimax.io/subscribe/coding-plan).

## GLM (Zhipu AI / Z.AI) models

| Model             | Use Case                                                 | Cost | Speed  |
| :---------------- | :------------------------------------------------------- | :--- | :----- |
| `glm/glm-5.4`     | Flagship with vision, 1M context, reasoning-effort tiers | $$   | Medium |
| `glm/glm-5.3`     | Text reasoning, 1M context                               | $$   | Medium |
| `glm/glm-5-turbo` | Fast inference, agent-optimized, 200K context            | $$   | Medium |

GLM models support thinking mode (reasoning is shown inline). TeXRA uses the
regional Responses API endpoint at `/api/v1`.

- **International (Z.AI)**: Get your API key at [z.ai](https://z.ai/); endpoint: api.z.ai
- **China (BigModel)**: Get your API key at [open.bigmodel.cn](https://open.bigmodel.cn/); endpoint: open.bigmodel.cn (default)
- **Coding Plan**: GLM offers monthly subscription plans as an alternative to pay-as-you-go, with access to all GLM models. A Coding Plan key uses the same endpoint as an API key in its region. If your key is covered by a plan, turn on **Use GLM Coding Plan** under **Models → Subscriptions → Coding plans**. Otherwise TeXRA estimates the cost per token. [Subscribe to the GLM Coding Plan](https://z.ai/subscribe).

## Meta (Muse) models

| Model                  | Use Case                                               | Cost | Speed  |
| :--------------------- | :----------------------------------------------------- | :--- | :----- |
| `meta/muse-wonder-1.0` | Flagship reasoning + vision + PDF, 1M ($4 / $20)       | $$$  | Medium |
| `meta/muse-spark-1.3`  | Balanced reasoning + vision + PDF, 1M ($1.25/$4.25)    | $$   | Medium |
| `meta/muse-ember-1.1`  | Fast budget reasoning + vision + PDF, 1M ($0.07/$0.35) | $    | Fast   |

Muse models always reason (effort is adjustable from `@minimal` to `@max`, and they do not accept `@none`). TeXRA
uses the Meta Model API's Responses endpoint, which preserves reasoning state across
turns and supports tool calling. The API is in public preview for US-based
developers.

Muse Ember 1.1 charges the same token rates at every context length. [Meta pricing](https://dev.meta.ai/docs/pricing-rate-limits)

- Get your API key at [dev.meta.ai](https://dev.meta.ai/) (Model API dashboard → API keys tab)

## Grok / xAI models

| Model          | Use Case                                  | Cost | Speed  |
| :------------- | :---------------------------------------- | :--- | :----- |
| `xai/grok-4.7` | Flagship reasoning + vision, 500K context | $$$  | Medium |

Direct xAI models (API key or Grok subscription) use xAI's Responses API. xAI
keeps each response for 30 days, so each model request in a chat sends only what is new
rather than the whole conversation.

Every direct provider route uses its vendor's Responses API (or Anthropic's
and Google's own APIs).

## Choosing a model

<ModelChoiceMatrix />

<p class="hero-caption">Choose a model by task type: each use case maps to a short list of recommended model references.</p>

## Setting API keys

TeXRA stores provider API keys in `~/.texra/secrets/` (a directory readable only by your user account and shared across the extension, desktop app, and CLI) and does not write them to settings files.

1.  **Open Settings**: Select the <wa-icon library="texra" name="settings-gear"></wa-icon> gear icon in the TeXRA panel header, or run **TeXRA: Open Settings** from the Command Palette.
2.  **Go to the Models page**: Find Kimi Code and GLM under **Subscriptions → Coding plans**. The **API keys** list shows other providers with their current key status (`Key set`, `Env`, or `Not set`).
3.  **Set the key**: Find your provider's row and select the <wa-icon library="texra" name="key"></wa-icon> **Set API key** button, then paste your key. If you don't have a key yet, select the <wa-icon library="texra" name="arrow-up-right-from-square"></wa-icon> button that opens the provider's API key page (for example **Open DeepSeek API key page**; its tooltip reads "Get API key from provider").

The Status column shows `Key set` once the key is stored. To replace a key, set it again; to remove one, select the <wa-icon library="texra" name="trash"></wa-icon> trash icon. Repeat for each provider you plan to use.

<ApiKeysHero />

<p class="hero-caption">The Models page's API keys list: each provider shows its key status and Set / Get / Remove actions.</p>

::: tip Per-provider settings
Expand a provider's row (select the chevron) to point requests at a custom endpoint, for providers that support it. The endpoint must serve the same API the provider's own does: the OpenAI Responses API for most providers, the Anthropic Messages API for Anthropic and the Gemini Interactions API for Google.
:::

You can also place a `.env` file in your workspace with variables such as `OPENAI_API_KEY`. Every task of the project reads it, in the extension, the desktop app and the CLI, so you don't need to enter keys each time.

If you have a ChatGPT or Grok subscription, you can sign in using your plan. Grok uses a one-time device code. Once an account is signed in, the plan pays for the models it serves, even when an API key for the same provider is set. To bill the key while staying signed in, turn on **Use an API key instead** in that subscription's section.

You can sign in to several accounts of one subscription, such as a personal ChatGPT account and a work workspace, with **Add account**. Each account gets a row of its own. The one marked **In use** is the account that new tasks bill; select **Use** on another row to switch. A task already running keeps the account it started with. **Sign out**, in the row's **⋯** menu, ends that account's session and removes its credentials. The account stays listed as signed out and marked **Sign-in needed**, so **Sign in** can bring it back, and **Remove** in its menu forgets it. When you sign out of the account in use, another signed-in account takes over. TeXRA never moves to another account by itself, not even when one reaches its plan's usage limit or the provider ends its session.

TeXRA shows the quota and reset times reported by ChatGPT replies. When no reply has reported usage, TeXRA checks the local Codex CLI. It matches the account ID or, if TeXRA has no ID, an email unique to one saved account. Other accounts show no figures until usage is available. **See usage on ChatGPT** opens ChatGPT's own usage page. Grok accounts show no usage.

Under **Models → Subscriptions → Coding plans**, enter a Kimi Code or GLM key. When you have a Kimi Code key, TeXRA prefers it for models also available through Moonshot. Turn off **Use Kimi Code** to prefer Moonshot. For GLM, select your region and enable plan tracking only if the key is covered by a subscription. See [Quick start → Add a key or connect a subscription](./quick-start.md#add-a-key-or-connect-a-subscription).

Under **Models → Models**, each provider’s list starts with the most recently released models. Models without a known release date appear last. Deprecated models have a separate list.

For ChatGPT subscriptions TeXRA uses each model's default input window. Adjust **Agents → Advanced → Compaction threshold** to control when TeXRA summarizes earlier messages. The default is 75% of the context limit. If your configuration sets `texra.chatgptCodex.contextWindowK`, that value still overrides the input window in thousands of tokens. Remove the entry to use the model default. The provider enforces the actual limit for your account.

## Customizing the model list

Choose which models appear in the model picker from **Settings → Models → Models**: toggle them on or off per provider (this selection is stored in TeXRA's user-wide state rather than a settings file and applies across the extension, desktop app, CLI `/model`, and assistant delegation). Qwen models are off by default. For models routed through ChatGPT, the picker shows only enabled models listed for your signed-in account. If OpenAI’s model list is temporarily unavailable, TeXRA uses its bundled catalog. [OpenAI account model discovery](https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference)

In the CLI TUI, run `/model` after a chat starts to see the models your current credentials can run. Mid-session switching is limited to models that share the active model's provider family; other entries are shown disabled with a reason, and the switch takes effect after the current response finishes. To change family, start a new chat with `--model`.

For headless CLI runs, list what is available with `texra models list` (or `texra models show <model>` for details), then pick a default for your project by setting the `texra.model` key in `.texra/config.json`, or override per run with `--model <model>` (an `@effort` or `+pro` suffix works here too):

<CliModelsHero />

<p class="hero-caption">The first column matches the references accepted by <code>--model</code> and shown in the tables above. <code>--all</code> includes models your current credentials cannot run, with the reason.</p>

## Next steps

- [The assistant and programs](./programs.md): what the assistant and its programs do
- [Configuration](./configuration.md): model-related settings
