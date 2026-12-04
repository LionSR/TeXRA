# Responsibility audit: what the 2026-12-03 run left open

Date: 2026-12-03
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `7c2a341`. It started from the open items of
`2026-11-30-responsibility-audit-left-open.md` and three read-only
comparisons: the harness against itself, the app against its three hosts,
and llm against the harness, the app and the terminal.

The PR that adds this note lands nine findings, one commit each:

- `readFrontmatter` (`packages/harness/src/common/parsing/frontmatterFence.ts`)
  reads a markdown file's YAML frontmatter for a skill, a plugin's command
  and a plugin's agent, which each split the fence, parsed the block and
  trimmed the body themselves.
- A `/config` row's group is `surfaces.cliConfig`
  (`packages/texra/src/shared/settings/settingSurfaces.ts`). `category` was
  on every placed row and read only by the terminal's panel; the `privacy`
  and `latex` groups had no row there.
- `ModelError`'s `quota.planType` is gone: no verdict set it, and
  `usageLimitMessage` worded it.
- llm's `modelRefOf` returns an unregistered string as written; the app's
  second `modelRefOf` and four inline fallbacks are gone.
- The terminal's proposal card and its headless summary read
  `modelSelectionLabel`, as the web card does.
- The extension's launch toast reads `modelSelectionLabel` too.
- A delegated input file's place under storage reads `relativeWithin`, and
  the view's turn clock reads `isWorking`.
- `runStatusWord` (`packages/harness/src/shared/session/sessionView.ts`) is
  the word the executions listing and the history query's `runs.status`
  both print.
- Item 3 of the 2026-11-30 note: a program file's name is checked by
  `SkillNameSchema`.

## Open

1. **A billing route's name has three writers.** In
   `packages/texra/src/ui/copy/modelAccess.ts`, `PLAN_NAMES` calls the Kimi
   plan "Kimi Code subscription" and `usageRouteBadge` calls it "Kimi Code";
   the badge also restates the two subscription labels as literals. The
   terminal's picker row (`packages/cli/src/runtime/models/modelAccess.ts`)
   special-cases a coding plan's `displayName`, and `cliModelStatus`
   lower-cases every label, so `texra models list` prints "chatgpt
   subscription". One name per route means choosing between the two Kimi
   names, and the tab-separated `models list` column is read by scripts.
2. **The agent proposal card is listed twice in the terminal.**
   `agentProposalApprovalSummary`
   (`packages/cli/src/runtime/approval/approvalSummaries.ts`) and
   `agentProposalMetadataLines`
   (`packages/cli/src/chat/tui/modals/AgentProposal.tsx`) order a script
   request's lines differently, cap a file group at 10 and at 5, and only
   the first trims the working directory. One list of lines with a tone,
   joined by the headless side and painted by the other, needs the call on
   whether the two caps are meant.
3. **Three codecs each decide which image types they take**
   (`packages/llm/src/api/anthropicMessages.ts`,
   `packages/llm/src/api/openaiResponsesCodec.ts`,
   `packages/llm/src/api/googleInteractions.ts`) beside the table the
   harness asks (`takesImageInput`, `packages/llm/src/protocol.ts`). The
   reachable difference is a multi-frame GIF on the Responses protocol: the
   table offers it and the codec fails the turn. Reading the table in the
   codecs makes Google refuse types outside its row.
   **Landed 2026-12-04**: the table owns the types and the still-GIF rule
   (`takesImageType`, `takesImageInput` with the bytes); the three codecs
   and `storedMediaPart` read it, and a multi-frame GIF on Responses is a
   skipped attachment. What remains:
   `2026-12-04-ownership-left-open.md`.
4. **`<plugin>:<name>` is built in three places and split in four**
   (`packages/harness/src/common/plugins/pluginPrograms.ts`,
   `packages/harness/src/skills/loadSkills.ts`,
   `packages/harness/src/agent/runtime/delegation/pluginAgents.ts`,
   `packages/harness/src/shared/schemas/runRecords.ts`). Only
   `QualifiedSkillNameSchema` rejects a second colon. Each builder is one
   template literal, so this is worth doing only with the split.
   **Landed 2026-12-04**: `qualifiedName` and `splitQualifiedName`
   (`packages/harness/src/shared/schemas/skillName.ts`).
5. **"The run has saved steps" is spelled at three sites**:
   `run.turn !== null || run.forkPoint !== null` in
   `packages/harness/src/shared/session/runActions.ts`, `acceptsFollowUp`
   (`packages/harness/src/shared/session/sessionView.ts`) and
   `packages/texra/src/shared/session/runStatusKey.ts`.
   **Landed 2026-12-04**: `hasSavedSteps` (`sessionView.ts`).
6. Items 1, 2, 4 and 5 of the 2026-11-30 note are unchanged.

## Checked and declined

- **One sentence for "no project is open".** Six call sites word it six
  ways, but each names what its action needs ("to create the sample
  project", "before changing …"); a shared sentence would drop that.
- **A second owner for `launchNotice`.** Only the extension has a view that
  can fail to reveal, so the toast stays there and reads the app's label.
- **The Pro mode chip** in the terminal's status bar and the web model
  picker beside `modelSelectionLabel`: three `=== 'pro'` tests, each one
  line, and the chips show the effective effort where the label shows the
  named one.
