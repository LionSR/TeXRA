# Responsibility audit: what the 2026-12-12 run left open

Date: 2026-12-12
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `593d44f`. Four read-only sweeps, cut by package instead of by
host this time: llm's providers against each other, the harness's tools,
utils and plugin code, the harness's runtime and session view, and the app
package. The open items of `2026-12-11-responsibility-audit-left-open.md`
and `2026-12-10-responsibility-audit-left-open.md` are unchanged.

The problem the landed findings share: a rule has an owner, and a second
site decides it again by hand, with a different answer for some input.

Landed in the PR that adds this note, one commit each:

- **A refused OpenAI request becomes a `ModelError` one way.**
  `sdkModelError` (`packages/llm/src/errors.ts`) reads the status, the wait
  the reply asks for and its `x-should-retry`. The WebSocket handshake
  refusal and error frame
  (`packages/llm/src/api/openaiResponsesWebSocket.ts`) and the JSON reply
  under HTTP 200 (`packages/llm/src/api/openaiResponses.ts`) built the
  error by hand from the status alone, so a 429 handshake with
  `retry-after: 7` was retried on the gate's own backoff and the JSON reply
  carried no request id.
- **Transcription refuses ambient OpenAI headers**, as both Responses
  transports do (`packages/llm/src/api/openaiTranscription.ts`).
- **A skipped call reads as skipped in the history query.** `readsSkipped`
  (`packages/harness/src/shared/schemas/toolResult.ts`) counts a child the
  user stopped; `tool_calls.status` said `failed` for it.
- **`glob` keeps the leading `/` of a match outside the workspace**: it
  reads the `display` `resolveToolPath` builds.
- **`plugin_manager install` asks the origin parser.** With no folder open
  the tool refused a GitHub source, a git URL and `~/plugin` before
  `parsePluginOrigin` saw them; the parser now refuses only a relative
  local folder.
- **A skill or command file is read as every instruction file is**
  (`readNormalizedFile`), so a CRLF `SKILL.md` reaches the model with LF.
  A plugin agent's description is collapsed with `collapseWhitespace`.
- **Small spellings from their owner**: the `executions` timestamp
  (`formatUtcSecond`), the background log cap (`formatCount`), the Codex
  turn's duration (`formatCompactDuration`), the progress phrase's counts
  (`formatResultCount`), the run listing's top-level runs (`topRuns`) and the
  figure after a compaction (`contextTokens`).

## Open

1. **A run's tool calls are counted by two rules.** `RunState.toolCalls`
   (`packages/harness/src/shared/session/runFacts.ts`) counts results that
   were not skipped and feeds the awaiting `agent` card's progress phrase;
   `RunView.toolCalls` (`packages/harness/src/shared/session/sessionViewUpdate.ts`)
   counts finished transcript rows and feeds the terminal's subagent list.
   A call cut short by the run's end, or a skipped call that opened a
   card, is in one count only. Whether such a call counts is the decision.
2. **A child run's duration has two clocks.** The script card
   (`packages/harness/src/shared/transcript/scriptStage.ts`) measures from
   first launch to last row; the delivery measures the last activation
   (`packages/harness/src/agent/runtime/AgentRunLifecycle.ts`) and prints
   it with `formatWallTime`. A child resumed an hour later reads 1h on one
   and seconds on the other.
3. **An estimate becomes tokens two ways.** `rangeOf`
   (`packages/harness/src/agent/runtime/run/compaction.ts`) scales the
   character estimate by the provider's last count; `contextTokens`
   (`packages/harness/src/agent/runtime/run/contextTokens.ts`) and the
   `context` tool use it raw after an edit. Keeping the last counted ratio
   on the run state is a design change to the state.
4. **Resuming a run with no saved configuration is refused twice**, by
   `nativeAgentRun` (`packages/texra/src/controllers/session/hostRunActions.ts`)
   in its own words and by `openResume`
   (`packages/harness/src/agent/runtime/resumeRun.ts`).
5. **A program's run is `task` in the `executions` listing and `agent` in
   the history query's `runs.kind`**
   (`packages/harness/src/agent/runtime/historyQuery/views.ts`). Changing
   either changes a documented model-facing contract.
6. **`web_search` and Loogle ignore a project's `.env` proxy.**
   `scopedOkClient` (`packages/harness/src/tools/timeouts.ts`) rides the
   process dispatcher; `web_fetch` builds `proxyAgent` from the project
   environment.
7. **A credential-looking variable name is three patterns**: the MCP
   spawn's (`packages/harness/src/tools/mcp/mcpServer.ts`) and the two in
   `packages/harness/src/logger/redaction.ts`. Sharing the wider one
   redacts more log text, which is a call.
8. **An outside file is pinned by content for a hook and by size and
   mtime for an MCP server** (`packages/harness/src/common/plugins/pluginHooks.ts`,
   `packages/harness/src/common/plugins/pluginDigest.ts`). Which rule wins
   is a security call.
9. **"The real path of a file that may not exist" has two readings**:
   `canonicalizePath` (`packages/harness/src/utils/files/canonicalPath.ts`)
   follows a dangling link, the write lane's `realPathOf`
   (`packages/harness/src/utils/files/fileWriteLane.ts`) climbs to the
   parent, so a write through such a link takes another lane.
10. **A marketplace `repo: "o/r.git"` becomes `…/o/r.git.git`**
    (`packages/harness/src/common/plugins/marketplace.ts`); the typed form
    strips the suffix in `parsePluginOrigin`.
    Landed 2026-12-13: both build the URL with `githubCloneUrl`
    (`marketplace.ts`), which drops a written `.git`.
11. **The trust review counts `SKILL.md` files, the loader drops invalid
    ones** (`packages/harness/src/common/plugins/pluginManifest.ts`).
12. **OAuth: expiry, transient statuses and revocation are decided per
    provider.** ChatGPT requires `expires_in` and ignores the token's
    `exp`; xAI defaults it and prefers `exp`
    (`packages/llm/src/oauth/chatgpt/chatgptProvider.ts`,
    `packages/llm/src/oauth/xai/xaiProvider.ts`). `oauthTokenErrorKind`
    (`packages/llm/src/oauth/oauthRequest.ts`) calls a 404 transient while
    the revocation retry asks `isRetryableStatus`. Revocation is written
    twice, with a retry and 30 s for ChatGPT and no retry and 5 s for Grok.
13. **MiniMax sends a temperature on a thinking request**
    (`packages/llm/src/api/responsesConfiguration.ts`), where every other
    row reads `controls.temperature`. Needs the provider's own answer.
14. **A missing Anthropic cache count is unknown in the usage and zero in
    the cost** (`packages/llm/src/api/anthropicMessages.ts`,
    `packages/llm/src/models/turnCost.ts`).
15. **The Claude Code launch prefers the environment's Anthropic key, the
    credential owner the stored one**
    (`packages/texra/src/tools/agentCli/claudeAgentConfig.ts`,
    `packages/llm/src/providers/credentials.ts`), and the status line
    reports the owner's answer.
16. **`texra run --input <dir>` lists LaTeX files with a raw glob**
    (`packages/texra/src/controllers/session/taskFiles.ts`): case-sensitive
    on POSIX, and it enters `build/` and `node_modules/`. `listWorkspaceFiles`
    is the owner; which directory set it skips for an input (the form's or
    the bulk operations', which also skips `notes/` and `figures/`) is the
    call that kept this out of the run.
17. **`CLAUDE_CONFIG_DIR` and `CODEX_HOME` move the session history read,
    not the skill folders** (`packages/texra/src/controllers/onboarding/agentHistoryProjects.ts`,
    `packages/harness/src/skills/skillSources.ts`).
18. **The `\criticize` confidence scale is worded twice for a model**
    (`packages/texra/src/tools/theory/programs/annotate.js`,
    `packages/texra/src/tools/DiagnosticsTool.ts`), and `annotate.js`
    carries its own brace scanner and `.tex`-only test.
19. **`ENTRY_TOOLS` names 25 tools by hand**
    (`packages/texra/src/agent/entryAgent.ts`); a renamed tool drops out of
    the entry agent silently.

20. **Model discovery renews a refused ChatGPT token on 401 alone**
    (`packages/llm/src/oauth/subscriptionAccounts.ts`); a turn renews on
    401 and 403. Held: each refresh writes a token, the launcher
    (`packages/texra/src/controllers/session/hostSnapshotSource.ts`) reads
    that write as a reason to check credentials again, and every new
    lookup gets its own retry, so a persistent 403 refreshes without end.
    It lands after the notification fix that separates an account change
    from a token rotation; `main` has the same loop on 401.

## Checked and declined

- **`turnText` in the history query**: the query reads a looser decoded
  row type than `TurnResult`, so calling the owner needs a wider parameter
  for one caller. The four lines stay.
- **`toErrorMessage` in `packages/llm/src/node.ts`**: the hand-written
  line agrees with the owner, and the fact-spread count refuses one more
  file naming the predicate.
- **`authOrRejectionKind`** has no reader outside `errors.ts` after the
  first item and is file-local now.
