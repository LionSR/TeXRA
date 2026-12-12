# Logic in the wrong layer: what the 2026-12-10 audit left open

Date: 2026-12-10
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`3dfce7f`. The open items of the
[2026-12-09 note](2026-12-09-layer-audit-left-open.md) each need a display
decision, so the run swept three new lenses: host-neutral logic written in
both GUI hosts, the terminal restating an app or harness rule, and generic
infrastructure in the app that the harness writes again (or app vocabulary
in the harness). Each candidate was checked against
`.agents/docs/refuted-candidates.json` and the earlier layer notes.

The PR that adds this note lands six findings, one commit each. A sixth,
an approved edit that rewrote a CRLF file as LF beside the app's editor save
that kept it, is #15445's first commit, found the same morning; it is left
to that PR.

- **A best-effort removal is the harness's.** `removeBestEffort` moves from
  the app to `packages/harness/src/utils/files/removeBestEffort.ts`; the
  harness's `removeTemporary` (media conversion) and the native-plugin
  loader's sweep of exited processes' copies are built on it.
- **The task tool names no app command.** The `texra tasks start --cwd`
  sentence moves from the harness's tool description to TeXRA's entry
  prompt.
- **A run with nothing to export fails one way.** `loadChatExportInput`
  fails with `TraceUnavailable`, as the HTML path does, so each host words
  a status once for every format.
- **`/skills` counts load issues with `skillLoadIssuesLabel`.**
- **An export's filename names the model by its catalog label**
  (`getModelLabel`), not by a regex written for dated snapshot ids.
- **A usage meter reads its window's span from llm.** llm sets
  `windowMinutes` on every window whose span it knows (the reply's, or that
  of a name it mints, `NAMED_WINDOW_MINUTES` in
  `packages/llm/src/providers/planUsage.ts`); the app's usage schema carries
  it and `subscriptionUsageWindowLabel` words the span, reading the
  provider's name only when none is known.

## Open

1. **The ChatGPT plan's name is decoded in UI copy.** `CHATGPT_PLAN_NAMES`
   (`packages/texra/src/ui/copy/modelAccess.ts`) reads the
   `chatgpt_plan_type` claim that llm takes from the token
   (`packages/llm/src/oauth/chatgpt/chatgptProvider.ts`). The vocabulary
   belongs beside the claim; left because the plan name also feeds the
   settings view's badge wording, which wants its own look.
2. **"Offer the install command only once its package manager is
   installed" is decided twice.** `promptGitMissing`
   (`packages/extension/src/commands/git/gitCommands.ts`) and the LaTeX tab
   (`packages/texra/src/ui/settings/tabs/LaTeXTab.ts`) both gate
   `installAdvice(...).command` on `platformManagerInstalled`. Same rule,
   same result today; one helper beside `installAdvice` would carry it.
   Small: take it with the next change to either site.
   Landed 2026-12-12: `offeredInstallCommand` beside `installAdvice`, read
   by both.
3. **The extension keeps its own first-run flag** (`WELCOME_SHOWN_KEY`,
   `packages/extension/src/extension.ts`) beside the app's onboarding
   funnel (`packages/texra/src/controllers/onboarding/onboardingFunnel.ts`),
   whose flags are user-scoped. A person who finished onboarding in the
   desktop or the terminal still gets the launcher revealed once in VS
   Code. Decision: should the reveal read the funnel's state?
4. **`texra setup` builds its own setup launch.** The terminal swaps in
   `entryAgent(SETUP_AGENT_NAME)` and waits for a message
   (`packages/cli/src/chat/tui/runChatTui.tsx`); the GUI's
   `openWindowSetup` (`packages/texra/src/controllers/onboarding/setupLaunch.ts`)
   starts the run on `SETUP_INSTRUCTION` with `resolveSetupLaunchModel` and
   refuses a second live setup run. Decision: should the terminal setup
   start on its own, as the windows do? If so, a host-neutral launch config
   comes out of `openWindowSetup` for both.
5. **The terminal's `/models` keeps its own catalog projection**
   (`listCliEnabledModelCatalog`, `packages/cli/src/runtime/models/enabledModels.ts`)
   beside `buildModelSelectionPage`
   (`packages/texra/src/controllers/settingsView/modelSelection.ts`), which
   adds the locked last model, provider names and the deprecated split.
   One projection both read, the tab grouping it, is the fix.
   Landed 2026-12-11: `enableableModelRows` beside the page builder; the
   tab joins its availability onto the rows, the terminal orders them.

## Checked and left

- **Which run events are news per host** (`attentionOf`'s `finished`,
  filtered by the desktop, the terminal and not read by the extension):
  declined in the 2026-11-20 note and closed in the 2026-11-25 note as a
  product decision per host.
- **The build-and-show steps and the compile fixer's launch** are the
  2026-11-27 and 2026-11-29 notes' items and still wait on their decisions.
- **The terminal continues only a held or cancelled root**: recorded in the
  2026-11-30 note as intended.
- `sweepStaleFiles` (`packages/texra/src/utils/files/pastedImageUtils.ts`)
  has only app readers; it stays.
- **The tool-edit preview's staging and disposal per host** (the desktop
  removes its files only after the diff closes, the extension whatever the
  close does) are #15442's.
- `formatCliSkillList` prints the raw source scope on purpose: it is a
  tab-separated machine listing.
