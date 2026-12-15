# Responsibility audit: what the 2026-11-29 run left open

Date: 2026-11-29
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `1477ad3`. It started from the open items of
`2026-11-28-responsibility-audit-left-open.md` and three read-only
comparisons: the hosts against each other, the app's modules against each
other and the harness, and the harness against llm.

The PR that adds this note lands six findings, one commit each:

- Item 2 of the 2026-11-28 note, a plan's two keys: a coding plan is named
  by its route only. The second id, the table that mapped it back
  (`PLAN_BY_PROVIDER`), and the usage controller's wrapper over the quota
  cache's `invalidate` are gone; the settings page takes a list of
  `PlanUsage` as the status bar does.
- A run's menu is one list (`RUN_MENU_ACTIONS`,
  `packages/texra/src/ui/progress/constants.ts`) that the run's `actions`
  filter; the header no longer picks a list by identity and program.
- `PLATFORM_PACKAGE_MANAGER`
  (`packages/texra/src/shared/constants/latexToolchain.ts`) is the one table
  the install advice, detection and the LaTeX tab's hint read.
- The `\criticize` scale is `CriticismSeveritySchema` and
  `CriticismConfidenceSchema` (`packages/texra/src/latex/criticismParser.ts`),
  read by the parser, the diagnostics tool's input and the entry a host
  receives.
- Three helpers the app restated read their owner
  (`formatIssuesForDiagnostics`, `formatResultCount`, `LAUNCH_FILE_LISTS`).
- The history listing and the executions listing order one session's runs
  with `compareByNewestCreationTime`.

## Open

1. **Where a path is in the workspace has two result types and three rules
   for no folder open.** `locateInWorkspace`
   (`packages/harness/src/utils/files/workspaceFS.ts`) returns its own
   `ResolvedPath`, which `pathToLocationIn`
   (`packages/harness/src/common/storage/fileLocation.ts`) copies field by
   field into `FileLocation`. A relative path with no root resolves against
   the working directory there, throws in `workspaceAbsolutePath`, and is a
   `ToolError` in `packages/harness/src/tools/pathResolution.ts`. Decision:
   one rule for no folder open; then the body moves to `fileLocation.ts`
   typed as `FileLocation` and `ResolvedPath` goes.
2. **A sign-in prompt is composed in each host.** The device-code body is
   near identical in
   `packages/extension/src/frontend/auth/subscriptionSignIn.ts` and
   `packages/desktop/src/main/desktopSignInPresenters.ts`, and the terminal
   (`packages/cli/src/runtime/models/subscriptionLogin.ts`) differs in the
   separator, the URL printed and the line after the browser opens. See
   `2026-11-24-subscription-sign-in-presenters-left-open.md`; the wording
   differences are user-visible, so one of them has to be chosen.
3. **The provider key list is built three times.** The settings page
   (`packages/texra/src/controllers/settingsView/providerKeyActions.ts`) and
   the extension's quick pick
   (`packages/extension/src/commands/api/apiKeyCommands.ts`) name a provider
   with its region, the terminal's form
   (`packages/cli/src/chat/tui/forms/ProviderApiKeyForm.tsx`) does not and
   alone appends the coding plan's name. One row builder in
   `providerKeyActions.ts`.
   2026-12-11: `providerKeyRows` also carries the region's key page;
   #15456 has the terminal's key forms read the rows.
4. **The cache-miss input count is derived twice in
   `packages/harness/src/agent/runtime/run/pricing.ts`** (`priceTurnUsage`
   omits it when the cached count exceeds the input, `reportUsage` clamps to
   zero), and both count cache writes as a miss while the stored field's
   doc says "billed at the full input rate". llm already reports the
   uncached count for Anthropic. Decision: what the field means.
5. **The extension logs a failed host verb twice.** `runHandler`
   (`packages/extension/src/progressView/extensionHostRequests.ts`) logs
   what the session bridge
   (`packages/texra/src/controllers/session/SessionBridge.ts`) logs again;
   the desktop's table logs nothing of its own. Check the path that does
   not go through the bridge before removing the first.
6. **`/login` and `/login status` word one preference two ways**
   (`packages/cli/src/runtime/models/modelAccessRoute.ts` against
   `formatModelPreferenceLine` in `packages/cli/src/chat/tui/apiStatus.ts`),
   and the terminal's model picker names a coding plan on a row
   (`packages/cli/src/runtime/models/modelAccess.ts`) where
   `modelAvailabilityLabel` says "API key set".
   Landed 2026-12-14 for the picker row: `modelAvailabilityLabel` names
   the plan for any `usageRoute`, and the picker reads it. The `/login`
   wording stands.
7. **Each agent CLI's listed models and accepted models are two
   declarations** (`packages/texra/src/shared/agentCliSettings.ts` against
   the rules in `packages/texra/src/tools/agentCli/`); the shared file holds
   no settings and only that directory imports it.
   Landed 2026-11-30: `listedAgentCliModels(rule)` (`agentCliModel.ts`)
   lists what each CLI's `AgentCliModelRule` accepts, the lists and default
   models sit beside the rules (`claudeAgentShared.ts`, `codexConfig.ts`),
   the effort schema in `agentCliModel.ts`, and the shared file is gone.
8. **`.tex` only, beside `isLatexFile`.** The inline criticism decorations
   (`packages/extension/src/frontend/latex/inlineCriticism.ts`), a named
   directory's expansion (`packages/texra/src/controllers/session/taskFiles.ts`)
   and the bulk formatter (`packages/texra/src/latex/formatter/indentDirectory.ts`)
   skip a `.ltx` file the compile and lint paths take.
9. Items 1, 3 and 4 of the 2026-11-28 note are unchanged.

## Checked and declined

- **Reading a stored response's text with `turnText`** in
  `packages/harness/src/agent/runtime/historyQuery/HistoryQuery.ts`. The
  row holds the stored turn, whose type is not the `TurnResult` the helper
  takes.
- **`listTasks` ordering by `launchedAt`**
  (`packages/texra/src/controllers/server/taskList.ts`). It merges several
  projects' runs, and a commit ordinal orders only within one session.
- **One stream for "model routing changed"** in the terminal and the host
  snapshot. The snapshot subscribes before it forks its followers; the
  terminal's is a cold stream. Sharing the predicate is all that is common,
  and `routedApiKeyProvider` already is that.
- **The desktop log line's schema in the renderer.** It decodes a file read
  back, where a line from another writer is expected; the writer's type is
  not a decoder.
