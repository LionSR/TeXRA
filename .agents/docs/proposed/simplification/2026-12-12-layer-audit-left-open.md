# Logic in the wrong layer: what the 2026-12-12 audit left open

Date: 2026-12-12
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`593d44f`. The open items of the
[2026-12-11 note](2026-12-11-layer-audit-left-open.md) each wait on a
decision or a design, so the run swept four lenses: the UI kit beside the
settings rows and llm, llm beside the harness and inside the harness, the
hosts beside the app's controllers, and the app beside the harness's
helpers. Each candidate was checked against
`.agents/docs/refuted-candidates.json` and the earlier notes. The hosts
lens found nothing new.

The PR that adds this note lands seven findings, one commit each. Their
theme: an upper layer restated a rule its lower layer owns, and the two
answers differed.

- **A usage record's cache split is the usage shape's.**
  `cacheReadSplit` (`packages/harness/src/shared/schemas/usage.ts`) answers
  the cache reads and the input they did not cover. `priceTurnUsage` and
  the usage log read it, and so do the Claude Code and Codex tools
  (`packages/texra/src/tools/agentCli/claudeAgent.ts`,
  `packages/texra/src/tools/agentCli/codex.ts`), whose records carried no
  `cacheMissInputTokens`: a parent's tree total undercounted its cache
  misses by its agent CLI children's share.
- **The approval policy's choices are the setting row's.**
  `APPROVAL_POLICY_SETTING.choices` carries each policy's description, as
  every other enum row does. `/config`, `/approval` and the settings view
  list the same choices in the same order; before, `/config` listed "Ask"
  first with no descriptions and the other two "Auto-approve" first.
- **A usage window's span is llm's alone.**
  `subscriptionUsageWindowLabel`
  (`packages/texra/src/ui/copy/subscriptionUsage.ts`) no longer reads a
  span out of a window's name. It called a ChatGPT `primary` window
  "5-hour" and a `secondary` one "7-day" where llm
  (`packages/llm/src/providers/planUsage.ts`) says the span is unknown
  without the reply's header.
- **A blank endpoint field resets the row**, as `/config` does, where the
  settings view stored an empty string
  (`packages/texra/src/ui/settings/components/profile/ProviderKeyList.ts`).
- **A launcher field reads a file's extension with `hasExtension`.**
  `fieldTakes` (`packages/texra/src/controllers/session/droppedFiles.ts`)
  fell back to the whole name, so a file named `tex` or `png`, or a dotfile
  `.tex`, was attached by a drop though the picker never lists it.
- **The Overleaf clone asks `probeVersion` whether git is installed**
  (`packages/texra/src/latex/overleafClone.ts`): five seconds at most, and
  a version printed on a non-zero exit counts, as in the setup probe.
- **`annotate` takes the LaTeX extensions `isLatexFile` takes**
  (`packages/texra/src/tools/theory/programs/annotate.js`). A named
  directory expands to `.ltx` and `.latex` files too, which the program
  refused.

## Open

1. **What a blank or padded settings field means is decided per tab and
   per host.** The Git tab trims and resets on blank; the Agents tab turns
   a blank number into zero (`onEmpty: 'zero'`,
   `packages/texra/src/ui/settings/tabs/AgentsTab.ts`); `/config`
   (`packages/cli/src/chat/tui/forms/CliConfigForm.tsx`) stores a string
   untrimmed, resets a blank string and refuses a blank number. One
   host-neutral reading beside `settingEnumChoices`
   (`packages/texra/src/shared/settingsView/settingRows.ts`) would answer a
   value, a reset or an error for a row and its raw text. Decision first:
   does a cleared number mean zero or the default?
2. **Whether a background command failed is read twice.** `failureOf`
   (`packages/harness/src/agent/runtime/processRun.ts`) and
   `deliverySummary` (`packages/harness/src/shared/subagentFollowup.ts`)
   both walk a `ProcessExit` in the same order (code 0, timed out, no
   code, a code) because the delivery carries no message for an exit
   failure. They agree today. One reading beside `ProcessExitSchema`
   (`packages/harness/src/shared/schemas/runRecords.ts`) that both word
   would hold it.
   Landed 2026-12-14: `exitFailure` beside the schema, read by both.
3. **The subscription-to-switch map is written twice**:
   `SUBSCRIPTION_SECTIONS`
   (`packages/texra/src/ui/settings/components/profile/SubscriptionSection.ts`)
   and `PREFER_SUBSCRIPTION`
   (`packages/harness/src/model/subscriptionAccess.ts`), both total over
   the sign-in providers. The harness would export the row by provider.
   Landed 2026-12-13: `PREFER_SUBSCRIPTION_SETTINGS` beside the rows
   (`packages/harness/src/shared/state/stateSettings.ts`), read by both.
4. **`annotate` carries its own copy of the brace-balanced macro scan**
   (`withoutAnnotations`, beside
   `packages/texra/src/latex/braceBalancedMacro.ts`). A program's module
   imports nothing of the app, so the copy stays until programs can take
   helpers; the two differ on an unclosed third group.
5. **The resources tool multiplies the cache-read price itself**
   (`pricesOf`, `packages/harness/src/tools/ResourcesTool.ts`) as
   `turnCost` does in llm. Worth it only if llm exports its listed rates.
6. Items 2 to 4 of the 2026-12-11 note and items 1, 3 and 4 of the
   2026-12-10 note stand.

## Checked and left

- **`HistoryQuery` joining a response's text itself** beside `turnText`:
  it reads the stored turn, whose type is wider than the `TurnResult`
  `turnText` takes; one function would need the wider type on six readers.
- **Provider or model branching in the harness**: none. Routes, context
  windows, media and reasoning facts are read from llm.
- **App vocabulary in the harness, and upward imports inside the app**:
  none. Every `@ui/` import outside `ui/` is copy.
- **Which commands the desktop palette lists** beside the extension's
  manifest is each host's presentation.
