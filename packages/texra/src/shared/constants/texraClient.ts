import type { ClientIdentity } from '@texra-ai/llm/node';

/**
 * TeXRA as a remote service is told: the client a ChatGPT sign-in
 * registers, the referrer on a Grok sign-in, the namespace a ChatGPT
 * plan's tools sit in, the client name an MCP server is told, the app the
 * Claude Agent SDK names in its requests and the agent Loogle and
 * Delphi.science are asked as.
 */
export const TEXRA_CLIENT: ClientIdentity = Object.freeze({
  name: 'TeXRA',
  id: 'texra',
});
