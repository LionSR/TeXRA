# Logic in the wrong layer: what the 2026-12-14 audit left open

Date: 2026-12-14
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`3eb2415`. It took items 2, 3 and 6 of the
[2026-12-13 note](2026-12-13-layer-audit-left-open.md) and item 2 of the
[2026-12-12 note](2026-12-12-layer-audit-left-open.md) first. Then it ran
three read-only sweeps: rules a host implements for itself, facts that
renderers derive, and knowledge sitting in the wrong one of llm, the
harness and the app. Each candidate was checked against
`.agents/docs/refuted-candidates.json` and the earlier notes.

The PR that adds this note lands eight findings, one commit each (a ninth, a retry's failure details on
every host, went with the retry request #15534 removed). Their
theme is that a lower layer already owns the fact, and a site above it
either parsed it back out of a string, or only one surface read it.

- **A usage window names its model as a field.** llm used to write
  `<model>:<name>` and read the span off the part after the colon, and the
  app split the same colon again for its label. Now `PlanUsageWindow` has a
  `model` field beside a bare `name`, and the resources tool reports the
  model as its own field.
- **Whether a command's exit failed is read once.** `exitFailure` sits
  beside `ProcessExitSchema` (`packages/harness/src/shared/schemas/runRecords.ts`).
  The process run's end and the background delivery line both read it.
- **The comment, Lean and `open_pdf` tools name a file by `display`**, as
  the read and edit tools do. Before, they printed the host's absolute path,
  the path as the model wrote it, or the workspace location.
- **Every subscription's account stands in for its unserved setup
  model.** `readSetupModels` used to name ChatGPT's route itself. Now it
  reads each switched-on sign-in's route and that route's provider from
  llm.
- **The SDK packages name no product.** Two error messages said "TeXRA",
  and the `agent` and `script` tool texts gave a LaTeX example.
- **A coding plan's model is labelled by its plan everywhere.**
  `modelAvailabilityLabel` names the plan for any `usageRoute`, so the
  settings list, the welcome page and `texra models list` no longer say
  "API key set" where the terminal picker named the plan.
- **A proposed program's switched-on options show everywhere.**
  `proposalOptionFlags` sits beside `getProposalFileGroups`. The terminal
  and headless summaries list the options on an "Options" line.

## Open

1. **Switching an installed plugin is decided per host.** The settings
   card switches any enabled plugin off
   (`packages/texra/src/ui/settings/components/plugins/PluginCard.ts`).
   The terminal's `/plugins` only disables a plugin that is enabled and
   trusted (`packages/cli/src/chat/tui/forms/PluginsListForm.tsx`).
   Otherwise it opens the trust review, so a plugin that changed after it
   was trusted cannot be switched off there. A `pluginRowToggle(row)` beside
   `pluginRowSwitchable` (`packages/texra/src/ui/copy/plugins.ts`) that both
   hosts dispatch on is the fix. Decision first: should Enter in the
   terminal disable, as the web switch does?
2. **The terminal's error row states a server error twice.**
   `transcriptRowBodyLines`
   (`packages/cli/src/chat/tui/render/transcriptRowLines.ts`) rewrites a
   5xx body as "<provider> returned HTTP <status>. <message>". The headline
   above it is already `errorRowText`'s "HTTP <status> <reason> – <message>".
   Dropping the body's restatement loses the provider name, which only the
   body carries. Decision first: should `modelFailureMessage` name the
   provider for every host?
3. **"Turning on a coding plan needs its key" is worded twice**:
   `applyStateSettingUpdate`
   (`packages/texra/src/controllers/settingsView/stateSettingWrite.ts`)
   and the terminal's `modelAccessSelection.ts`. The facts agree today. One
   sentence in `packages/texra/src/ui/copy/accountAuth.ts` would hold it,
   with the terminal adding only its own way to add the key.
   Landed 2026-12-15: `ACCOUNT_OUTCOME.planNeedsKey` is that sentence.
4. **The tip after saving a coding-plan key depends on the terminal
   path.** `/key` goes through `applyCliProviderApiKey`, which adds the
   plan's tip. `/config` → API keys calls `commitProviderKey` directly and
   shows none. The tip belongs beside `commitProviderKey`
   (`packages/texra/src/controllers/settingsView/providerKeyActions.ts`).
   Landed 2026-12-15: the shared save step reports the tip through the
   host's dialogs, so `/config`, the VS Code command and the settings page
   show it too; each host names only where it shows the plan's switch.
5. **The fallback notice is worded by the harness and again by the
   terminal.** `Fallback.notice`
   (`packages/harness/src/model/runModelDecision.ts`) is what the `agent`
   tool logs. The terminal ignores it and builds a longer sentence, with
   the reason and the available models, from `chooseLaunchModel`'s rows
   (`packages/cli/src/runtime/models/modelAccess.ts`). `chooseLaunchModel`
   holds the rows and could return the reasoned notice for both.
6. **The transcription key is read through a deprecated chat model.**
   `hostDraftRequests.ts` asks for `ownKeyCredential` with
   `MODEL_CONFIGS['openai/gpt-4o-2024-11-20']`. llm-zoo now marks that id
   deprecated, and it is missing from `PINNED`
   (`packages/texra/test/model/PinnedModels.vitest.ts`), so the bump that
   retires it fails nothing. The decision is item 1 of the
   [2026-11-15 note](2026-11-15-layer-misplacements-left-open.md). Until
   it is made, the id belongs in `PINNED`.
7. **A sign-out is reported in different lines per host.** The settings
   body (`packages/texra/src/controllers/settingsView/settingsViewBody.ts`)
   shows "Signed out of X (acct)." alone when no other account takes over;
   `texra auth logout`
   (`packages/cli/src/commands/_helpers/subscriptionAuthCommand.ts`) and
   `/logout` also say the plan is disabled. `signOutReport`
   (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`)
   would return the lines for every host to join. Found 2026-12-15 and
   held back: #15551 (consolidation audit) rewrites the same report
   module and its copy; take it once that lands.
8. Items 1, 4, 5 and 7 of the 2026-12-13 note, items 1, 4 and 5 of the
   2026-12-12 note, items 2 to 4 of the 2026-12-11 note and items 1, 3 and
   4 of the 2026-12-10 note stand.

## Checked and left

- **The picker's "expensive" badge and fast-first order read the published
  price** (`packages/texra/src/controllers/settingsView/modelSelection.ts`),
  while the row's cost is the route's, which is $0 on a plan. The tooltip
  is stated to describe the model as published, and the fast-first order
  uses price as a stand-in for the model's speed, which the route does not
  change. Reading the route's price would sort plan models first for no
  reason.
- **The trace viewer's existence check against `readReplay`'s** (item 3
  of the 2026-12-11 note): same result while the shell subscribes only to
  the trace's own run. Left.
- **The GitHub Action template's key names** (item 4 of the 2026-11-22
  note): the action's inputs are defined in its own repository.
