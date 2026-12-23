---
created: 2026-10-31
status: proposed (blocked on Anthropic's approval; nothing is built)
---

# A Claude plan as a model route, through the Claude Agent SDK

A person who pays for Claude should be able to pick a Claude model for a TeXRA run
and have their plan pay, as ChatGPT and Grok plans do now. Today the plan can run a
child (`packages/texra/src/tools/agentCli/claudeAgent.ts`, Claude Code with its own
sign-in, prompt and tools) but cannot be the model of a run, which is what TeXRA's
instructions, tools, approvals and transcript need.

Shortened on 2026-12-22. The full design, with the option comparison and the reading
of OpenCode's code, is at
`e7d8900a:.agents/docs/proposed/feature/2026-10-31-claude-agent-model-route.md`.

## The gate

The Agent SDK overview said on 2026-10-31:

> Unless previously approved, Anthropic does not allow third party developers to
> offer claude.ai login or rate limits for their products, including agents built on
> the Claude Agent SDK.

**First step: the owner asks Anthropic for written approval.** Build nothing before
the answer. If it is no, delete this note; the API key and the `claude_code` tool
stay. OpenCode says it has approval, which would not cover TeXRA, and it removed an
earlier version after a legal request. The route is shown as **Claude Agent**, never
"Claude Code".

## The design, if approved

Holding the plan's OAuth token and calling the API as Claude Code is refused: it
impersonates the client. Instead, TeXRA runs the person's own `claude` program and
keeps the only loop and the only history.

- **Route.** A `claude-agent` kind in the model route decision, declinable like the
  other plans. No credential enters TeXRA. A missing program, a missing sign-in or an
  old version is a `ModelError` naming the command to run.
- **One process per binding.** A scoped `Model` in `packages/llm`, like the Responses
  WebSocket one, so a model switch, a rebind, the run's end and a resume need no
  registry or idle timer.
- **A turn waits at the tool boundary.** TeXRA's tools reach Claude through one
  in-process MCP server whose handler returns a promise. When Claude's message ends
  with a call, the turn completes with that call; TeXRA runs the tool under its own
  approval; the next request resolves the promise and the same Claude turn goes on.
- **Tool calls are serial on Claude's side**, because the call id arrives through a
  `PreToolUse` hook with one slot. PDF pages and images go back through
  `PostToolUse`.
- **Claude Code is reduced to a model**: no tools, settings, hooks, skills, memory or
  compaction of its own.
- **Nothing is persisted.** The Claude session only speeds up an exact prefix. After
  a compaction, an edit or a restart, the whole conversation is sent as one message.
- **Cost** is $0 under a plan login. Tokens are counted either way.

**What it costs us:** a fourth protocol in `packages/llm` that is a process, one live
process per bound run, an estimated 800 to 1,000 lines, and breakage whenever Claude
Code changes an option.

## Order

1. **Approval.**
2. **A throwaway spike** that answers: does a plain `systemPrompt` replace the coding
   preset under a plan login; can Claude Code's own retries be turned off, since
   TeXRA has the one retry loop; startup time; PDF and image input; usage counts;
   draining after an interrupt.
3. **The route**, then its row in Settings and the docs.
