# Consolidation and natives: what the 2026-12-15 audit left open

Date: 2026-12-15
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library, Effect or Node provide. Earlier runs swept the
whole tree, so this one read what landed since 2026-12-13: the agent-CLI
tools (the Antigravity tool is the third of its kind), the subscription
accounts and their usage, and the other files those days changed. Item 1 of
the 2026-12-14 note is closed here; its items 2 and 3 are unchanged.

Landed in the PR that adds this note, one commit each:

- **A fetch deadline is a `Duration` its caller holds once.**
  `retryTransientFetch` and `withRequestTimeout`
  (`packages/harness/src/tools/timeouts.ts`) take a `Duration.Input`; WebFetch,
  WebSearch and Loogle each rebuilt one from a millisecond constant to word
  the timeout message. The option on the plugins entry is now `timeout`.
- **The agent-CLI tools read approval and build the call card once**
  (`packages/texra/src/tools/agentCli/agentCliShared.ts`): `agentCliTool`
  reads `ChildRuns.autoApproved` and hands it to `prepare`, and
  `agentCliCallCard` is the card `codex` and `antigravity` each wrote.
- **Owners beside a hand-written copy**: the executions tool words a listed
  file's size with `formatBytes`, as the CLI's listing of the same entries
  does; `scripts/texra-services.mjs` signals a process one way.
- **A sign-in and an account switch are reported by one owner**
  (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`):
  the chat's `/login` calls `announceSignIn`, and the CLI command, the chat
  and the settings page read `switchReport`. Three copy entries nothing read
  are gone.
- **The settings view opens an outside link one way** (`openExternalUrl`,
  `packages/texra/src/ui/settings/messageDispatcher.ts`).
- **A plan's windows are passed on as they are**, and the Codex rate-limit
  read clamps with `Number.clamp`.

## Open

1. **"A plan with no key shows no meter" is decided three times**
   (`packages/texra/src/controllers/session/hostSnapshotSource.ts`,
   `packages/texra/src/ui/settings/components/profile/SubscriptionUsageRow.ts`
   and `formatSubscriptionUsageSummary` in
   `packages/texra/src/ui/copy/subscriptionUsage.ts`), each testing
   `unknown === 'missing_credentials'`. `planUsageOf`
   (`packages/texra/src/controllers/modelAccess/subscriptionUsage/subscriptionUsage.ts`)
   could answer no meter for it, as it does for an unread quota. The
   terminal's status bar (`packages/cli/src/chat/tui/panes/StatusBar.tsx`)
   reads `subscriptionUsage` itself and has no such test, so what it shows
   for a keyless plan would change too; that needs a look at a terminal with
   such a plan selected.
2. **The Codex rate-limit answer is turned into usage windows in the harness**
   (`askCodex`, `packages/harness/src/agent/runtime/modelAccess/planQuotas.ts`),
   beside `usageWindow` and `CHATGPT_WINDOWS` in
   `packages/llm/src/providers/planUsage.ts`, which build the same windows
   from a reply's headers. Moving the mapping to llm adds an export to its
   entry; the Codex path also drops a negative reset time, which
   `usageWindow` does not.
3. **"The subscription pays" is decided in two layers**
   (`packages/harness/src/model/modelSettings.ts` and `subscriptionOn` in
   `packages/texra/src/shared/model/subscriptionAuthStatus.ts`). They differ
   only for a session that cannot be read, which the harness counts as on
   and the app never sees. One exported predicate would do for both.
4. **The CLI words a sign-out twice** (`logoutLines` in
   `packages/cli/src/chat/tui/commands/handlers/loginCommands.ts` and the
   `logout` command in
   `packages/cli/src/commands/_helpers/subscriptionAuthCommand.ts`): the
   not-signed-in line, then the two report lines. The command also builds a
   JSON payload from the same result, so the shared piece is the lines only.
5. **`claude_code` declares no call card, icon or terminal output**, where
   `codex` and `antigravity` declare all three
   (`packages/texra/src/tools/agentCli/claudeAgentPlugin.ts`). If that is an
   omission, `agentCliTool` can own the card for all three; it changes how a
   Claude Code call renders, so it is the owner's call.

## Checked and declined

- **`scripts/aliases.mjs` reading the root `paths` through `compilerOptions`**
  (`scripts/tsProject.mjs`): that parses the whole project, listing every
  included file, on each Vite, Vitest and oxlint config load.
- **`reportCheckFailures` for `scripts/verify-desktop.mjs`**: the owner calls
  `process.exit(1)`; the desktop check sets `process.exitCode` so its child
  processes and timers wind down.
- **`signedInAccount` for the three hand-written `active?.signedIn` tests**:
  they hold llm's session status, not the app's, so the helper's parameter
  would widen for no shorter line.
- **One reader of an `HttpClientError`'s status for the two in
  `planQuotas.ts`**: a file-local helper as long as the two reads.
