# TeXRA

TeXRA is an open-source workspace for recursive collective intelligence. A society of models works together on a problem too hard for any one of them, or on a whole new direction.

<AppShot
  name="society"
  :beats="5"
  :width="1240"
  :height="690"
  alt="The TeXRA desktop app: one task on the Yang–Mills mass gap, with groups of agents that started agents of their own. One group proved the easy case, one found the main argument wrong, and a new group starts on a new idea."
/>

<p class="hero-caption">The desktop app on an example task. The assistant split the work into groups, and each group started agents of its own.</p>

## Get started

1. [**Install**](./installation.md) the desktop app, the VS Code extension or the CLI.
2. [**Connect a model**](./installation.md#setting-up-api-keys) with an API key or a subscription.
3. [**Run a first task**](./quick-start.md) on one of your own files.

The three apps share your settings, credentials and task history. On macOS and
Linux, a task you start in one keeps running after you close it, and you can
follow it from another.

## What to ask for

| Task                                      | Guide                                      |
| ----------------------------------------- | ------------------------------------------ |
| Work toward a goal until it is met        | [Agents](./agents.md)                      |
| Try many problems or cases in parallel    | [Agents](./agents.md)                      |
| Check a derivation, search the literature | [Research](./research-tools.md)            |
| Prove or formalize a statement            | [Lean 4](./lean.md)                        |
| Revise a draft, draw a figure             | [Writing](./writing.md)                    |
| Keep several projects moving              | [Bot in the desktop app](./desktop.md#bot) |
| Build your own app on the same runtime    | [Worldline](/worldline)                    |

## Privacy and data handling

**Personal API keys.** API calls go directly from your machine to the selected
model provider without passing through TeXRA servers. Your API keys go only
to the provider endpoint.

**[Slack in TeXRA Desktop](./desktop.md#slack).** When you connect Slack,
Slack sends channel events to TeXRA Cloud for channels the bot joins.
TeXRA Cloud relays your requests, replies, searches and shared files.
Your computer runs the task and sends relevant Slack context, including
nearby channel messages, to your chosen model provider.

**Provider subscriptions** (ChatGPT, Grok, Kimi Code, and the GLM Coding Plan).
Requests go directly from your machine to the provider. Connect ChatGPT
or Grok under **Settings → Models → Subscriptions** or use `/login` in the
CLI. In the **Coding plans** section, enter a Kimi Code or GLM key. For
GLM, enable plan tracking only when your key is covered by the plan.

In all modes, API keys are stored locally in `~/.texra/secrets/` (shared across
the extension, desktop app, and CLI, with owner-only file permissions; not
keychain-encrypted). You can also supply them via environment variables or a
`.env` file in your project.

## Support

Issues and feature requests: [GitHub](https://github.com/LionSR/TeXRA).
Contact: [contact@texra.ai](mailto:contact@texra.ai).
