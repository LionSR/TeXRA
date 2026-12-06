# Responsibility audit: what the 2026-12-05 run left open

Date: 2026-12-05
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `6cba3eb`. It started from the open items of
`2026-12-04-responsibility-audit-left-open.md` and
`2026-12-04-ownership-left-open.md`, and three read-only comparisons the
earlier runs had not made: the app's tools and llm against the harness's
command and request helpers, the three hosts against each other, and the
build, gate and release scripts against the lists they restate.

The problem the landed findings share: one rule answered differently at
the sites that each wrote it, where one of them already owned it.

Landed in the PR that adds this note, one commit each:

- Bare `texra config` and `texra config edit`
  (`packages/cli/src/commands/config.ts`) read
  `interactiveTerminalFailure`, as chat, setup, init and resume do (item 1
  of "App, llm and host decisions" in the 2026-12-04 ownership note).
- The executions listing
  (`packages/harness/src/tools/executions/executionListing.ts`) returns an
  empty page for an offset past its end, as the conversation page and the
  search results do; its two single-caller helpers go (item 2 of the
  2026-12-04 note).
- The Lean language server
  (`packages/texra/src/tools/lean/direct/leanServer.ts`) starts with
  `inheritedEnv` on the command directories, the environment `lake build`
  has.
- `executeCommand` has one output ceiling, `MAX_OUTPUT_CHARS`
  (`packages/harness/src/utils/system/execUtils.ts`); its `maxBuffer`
  option, the two constants that passed the default, and lake's tail cap
  go.
- `bash` with `run_in_background` in a one-shot run
  (`packages/harness/src/tools/bash.ts`) runs in the foreground and says
  so, as `script` and `agent` do.
- A failed write of an arXiv download
  (`packages/texra/src/latex/arxivProcessor.ts`) is permanent.
- `scripts/check-effect-diagnostics.mjs` covers the llm live suites and
  the desktop's tooling project.
- `scripts/sync-notice-files.mjs` generates and checks each package's
  `LICENSE.txt` beside the three `NOTICE.txt` copies.
- `packages/cli/scripts/validate-run.mjs` reads `serviceLogPath`; two
  directories no suite is in leave `PURE_DIRS` (`vitest.config.mjs`).
- `texra history list` and the `/resume` form word a run's status from the
  session view (`packages/cli/src/runtime/history.ts`), as `history show`,
  `texra tasks` and the windows do.
- `/resume <id>` raises the invalid-task-id error `requireTaskId` raises.
- `texra plugin enable` (`packages/cli/src/commands/plugin.ts`) shows the
  review and declines without asking in a run that takes no input.

## Open

1. **The plugin trust question is built four ways.** Landed 2026-12-06
   (`pluginTrustLines`). The request card's
   summary (`packages/cli/src/runtime/approval/approvalSummaries.ts`)
   leads with `REQUEST_ASK.nativeCode` and the plugin's path and digest;
   the settings view
   (`packages/texra/src/controllers/settingsView/settingsPluginCommands.ts`),
   `texra plugin enable` (`packages/cli/src/commands/plugin.ts`) and the
   terminal's `/plugins`
   (`packages/cli/src/chat/tui/forms/PluginsListForm.tsx`) show the
   review's lines only, where the native paragraph sits among the others.
   `REQUEST_ASK.nativeCode` is documented as said wherever trust is asked.
   One `{ title, detail }` builder beside `pluginTrustFacts` changes what
   three surfaces say.
2. **Whether a command may prompt is decided per command.**
   `packages/cli/src/commands/clone.ts` requires an interactive mode and
   text output, `packages/cli/src/runtime/pruneStorage.ts` the mode alone,
   `packages/cli/src/runtime/platform/updateChecker.ts` its own terminal
   test. The call: whether a non-text output format forbids a prompt.
3. **Three exports of the `/plugins` entry have no consumer outside the
   harness and its suites**: `assertNoParentTraversal`,
   `withRequestTimeout` and `runEntryUnder`
   (`packages/harness/src/tools/pluginSurface.ts`). Two suites import them
   through the entry, so dropping them moves those imports. Item 4 of
   `2026-11-20-declarations-without-an-owner-left-open.md` names clients
   that no longer exist.
4. **Which SDK entries are browser-safe is written beside `exports`**: a
   denylist in `oxlint.config.mts`, an allowlist in
   `packages/harness/scripts/validate-artifacts.mjs` and the entry files
   of `CORE`. A new subpath is in none of them, and the llm root entry,
   which the webviews import, is browser-built nowhere.
5. **The SDK pair is packed by two routines**
   (`packages/harness/scripts/publish-npm.mjs`,
   `packages/harness/scripts/example-packed.mjs`), and the release job
   packs three times, so the tarball the example tests is not the one
   published. It is the publish path: it needs a dry run.
6. **The extension's webview list is written at six sites**
   (`packages/extension/vite.config.mts`, three scripts of
   `packages/extension/package.json`, `scripts/verify-vsix-contents.mjs`,
   `scripts/extension-package-utils.mjs`,
   `scripts/verify-extension-package-invariants.mjs`). An entry added to
   the Vite config alone is never built.
7. **The device-code sign-in text is built twice**
   (`packages/cli/src/runtime/models/subscriptionLogin.ts`,
   `packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`):
   the terminal prints the complete verification URL, the windows the
   base one beside a button.
8. Items 1, 3 and 5 to 7 of the 2026-12-04 note are unchanged.

## Checked and declined

- **One builder for the line that says how to check on a background run**
  (item 4 of the 2026-12-04 note): the four sentences name different
  things to read (a child's progress, a task's answer, a command's output,
  a script's calls); what they share is the path.
- **A parent-traversal test by segment in
  `packages/texra/src/utils/system/binaryResolver.ts`**: its callers pass
  tool names from the app's own tables.
- **A shared `import.meta.url` shim** for
  `scripts/code-sandbox-worker.mjs` and
  `packages/extension/esbuild.config.mjs`: the extension's banner carries
  two other statements, so the shared part is one line.
- **The Effect plugin on `packages/harness/tsconfig.example.json`**: it
  compiles under the settings a consumer of the packed package has.
