# Supported AI providers

_Last Updated: December 22, 2026_

Requests go straight from your computer to the provider you choose, and that provider's terms apply.

| Provider            | Headquarters           | Terms / Privacy                                                                                                                                                            |
| ------------------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anthropic (Claude)  | San Francisco, CA, USA | [Terms](https://legal.anthropic.com/) · [Privacy](https://docs.anthropic.com/en/docs/legal-center/privacy) · [AUP](https://www.anthropic.com/legal/aup)                    |
| OpenAI (GPT)        | San Francisco, CA, USA | [Terms](https://openai.com/policies/row-terms-of-use/) · [Privacy](https://openai.com/policies/row-privacy-policy/) · [Usage](https://openai.com/policies/usage-policies/) |
| Google (Gemini)     | Mountain View, CA, USA | [Terms](https://ai.google.dev/gemini-api/terms) · [Privacy](https://policies.google.com/privacy)                                                                           |
| xAI (Grok)          | San Francisco, CA, USA | [Terms](https://x.ai/legal/terms-of-service) · [Privacy](https://x.ai/legal/privacy-policy)                                                                                |
| DeepSeek            | Hangzhou, China        | [Terms](https://cdn.deepseek.com/policies/en-US/deepseek-terms-of-use.html) · [Privacy](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html)              |
| Moonshot AI (Kimi)  | Beijing, China         | [Terms](https://platform.moonshot.ai/docs/agreement/modeluse) · [Privacy](https://platform.moonshot.ai/docs/agreement/userprivacy)                                         |
| DashScope (Alibaba) | Hangzhou, China        | [Terms](https://www.alibabacloud.com/help/en/legal/) · [Privacy](https://www.alibabacloud.com/help/en/legal/latest/alibaba-cloud-international-website-privacy-policy)     |
| MiniMax             | Beijing, China         | [Terms](https://www.minimax.io/platform/protocol/terms-of-service) · [Privacy](https://www.minimax.io/platform/protocol/privacy-policy)                                    |
| Zhipu AI (GLM)      | Beijing, China         | [Terms](https://docs.z.ai/legal-agreement/terms-of-use) · [Privacy](https://docs.z.ai/legal-agreement/privacy-policy)                                                      |
| Meta (Muse)         | Menlo Park, CA, USA    | Model API terms presented at [dev.meta.ai](https://dev.meta.ai/) signup · [Privacy](https://www.facebook.com/privacy/policy/)                                              |

## Access modes

- **Personal API keys**: When you use your own API keys, requests go directly from the TeXRA app on your computer to the provider.
- **Provider subscriptions**: When you connect a provider subscription (ChatGPT or Grok via OAuth sign-in, or a Kimi Code / GLM Coding Plan via its plan-specific key), requests also go directly from your computer to that provider.
- **Coding agents**: Codex, Claude Code and Antigravity are their makers' own programs. They use your sign-in there and contact their provider themselves. With [Codex Cloud](./guide/agents.md#codex-cloud), the agent works on OpenAI's computers, and its conversation and files are kept there.

Your prompts, documents and answers do not pass through TeXRA servers, with one exception: if you connect [Slack](./guide/desktop.md#slack-privacy), Bot's Slack messages go through a TeXRA relay. TeXRA also receives anonymous usage metadata, unless you [turn it off](./guide/configuration.md#usage-logging).

## Your responsibility

You are responsible for selecting providers that comply with the data protection laws applicable to you (e.g., GDPR, UK GDPR, CCPA). Some providers operate in jurisdictions with different data protection standards. Review each provider's policies before use.

See also: [Terms of service](/terms)
