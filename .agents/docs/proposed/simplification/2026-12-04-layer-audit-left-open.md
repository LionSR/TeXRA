# Logic in the wrong layer: what the 2026-12-04 audit left open

Date: 2026-12-04
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`33b4198`. It took item 1 of the
[2026-12-03 note](2026-12-03-layer-audit-left-open.md), then ran three
read-only sweeps over the parts the earlier layer audits had not read: the
harness below the runtime (`utils/`, `common/`, `tools/`, `agent/prompt`,
`agent/trace`, `agent/memory`), the app's UI kit and plugins, and the three
hosts' non-view code.

The PR that adds this note lands ten findings under one rule: a module
sits in the layer of the fact it states, beside its readers.

- **One owner across hosts.** `modelChipFacts`
  (`packages/texra/src/shared/model/modelPicker.ts`) gives the terminal's
  status bar and the web picker the chip's name, level and pro mark. An
  attached image's draft chip is `imageChip`
  (`packages/texra/src/shared/utils/pastedImageName.ts`). `texra init`
  writes its answers under the setting rows' stored keys.
- **The kit.** The run-kind icons (`ui/wa/icons.ts`) are a table in
  `RunTab.ts`; `renderQuotaBar` is gone and its callers pass the tone to
  `renderMeterBar`; the request card's rules are
  `packages/texra/src/ui/progress/components/BaseRequestPanel.styles.ts`.
  `codingPlanForUsageSetting` is beside the plan catalog.
- **Harness.** The Claude Code tool table left `common/plugins/hookConfig.ts`
  for `packages/harness/src/tools/claudeTools.ts`. The watch retry schedule
  is the file secret store's, `buildErrorLogData` the trace's, and
  `parseWorkingDirectory` the launch's
  (`packages/harness/src/agent/runtime/AgentLaunchContext.ts`). `globEscape`,
  read only by the glob tool, is left to #15366, which deletes it.

## Open

Items 2 to 6 of the 2026-12-03 note stand as written. New:

1. **Memory is decided from a prompt module's constants and from the prompt's
   text.** `packages/harness/src/agent/runtime/loop/step.ts` turns memory on
   only when the run offers one of `EXTERNAL_ROOT_TOOLS`
   (`packages/harness/src/agent/prompt/workspaceInfo.ts`), and decides
   whether to list the memory paths by testing whether the stored opening
   system text includes the words "Accessible external directories". That
   text also holds the run's own system text and the project's `AGENTS.md`,
   so either containing the phrase drops the paths. `buildWorkspaceInfoBlock`
   then tests the same tool list against `offered` again. Proposed: the tool
   list beside `memoryFolders`
   (`packages/harness/src/agent/memory/memoryLayout.ts`), the block lists the
   folders it is given, and "the opening listed the folders" becomes a fact
   the step records. Left because the last part is a stored fact and the
   prompt's golden fixture changes.
2. **The dispatch names `read_file` whatever the run offers.**
   `formatAttachmentSummary`
   (`packages/harness/src/tools/core/toolResultText.ts`, one reader:
   `agent/runtime/loop/toolUseDispatch.ts`) ends "Use the read_file tool to
   read them." A program or a plugin agent without that tool is told to call
   it. It changes what the model reads, so it needs a decision: name the
   tool only when the step offers it, or drop the sentence.
3. **A built-in tool knows how the terminal prints paths.**
   `packages/harness/src/tools/ExecutionsTool.ts` retries a workspace-file
   read with a `workspace/` prefix removed because `texra history` prints
   paths that way (`packages/cli/src/runtime/history.ts`). Either the CLI
   prints the path the tool takes, or the fallback stays; which depends on
   whether a model reads that listing.
   Landed 2026-12-06 (the [2026-12-06 note](2026-12-06-layer-audit-left-open.md)):
   `texra history show` lists `workspaceFiles` apart and the fallback is
   gone; checked again 2026-12-08.
4. **The `resources` tool finds the caps over a run differently from the
   code that enforces them.** `capsOver`
   (`packages/harness/src/tools/ResourcesTool.ts`) walks `run.launch`, kept
   after a child is detached; `packages/harness/src/agent/runtime/spendCap.ts`
   sums over `childIds`, which a detached child leaves. Not reproduced. The
   walk belongs to the cap's owner.
   Landed 2026-12-06 in #15399: `capsOver` is in `spendCap.ts` and walks the
   `ancestors` whose `treeUsage` the run counts toward, the sums the
   enforcement reads; a detached child counts toward no cap of its
   launcher's.
5. **The web settings page refuses to switch on a model that cannot run
   yet** (`packages/texra/src/ui/settings/components/profile/ModelSelectionList.ts`:
   `!available && !model.enabled`); `setModelEnabled`
   (`packages/harness/src/model/computeModelOptions.ts`) and the terminal's
   `/models` form allow it. One rule, in the writer or on the row the
   controller builds; which one is a decision.
6. **`turnLayout` classifies tools by name** (#15366 edits the same lines)
   (`packages/texra/src/ui/progress/turnLayout.ts`: `grep`, `glob`, `agent`)
   beside the row model that owns what a tool name selects
   (`packages/harness/src/shared/tools/toolKind.ts`). A `category` on the
   row model would take the names out of the view; it is a new field on a
   shared shape for one reader.
7. **The LaTeX settings tab lists each dependency's tools by hand**
   (`packages/texra/src/ui/settings/tabs/LaTeXTab.ts`), repeating
   `LATEX_DEPENDENCIES[*].needs`
   (`packages/texra/src/shared/constants/latexToolchain.ts`) without Perl.
8. **`texra tasks start` tells an interactive task it will exit.**
   `packages/cli/src/commands/tasks.ts` wraps the instruction with
   `formatToolUseAgentRunInstruction` ("This CLI run exits after your final
   response"), but the service starts the task interactive and
   `texra tasks send` continues it. A prompt change, so not taken here.

## Checked and left

- **`renderKeyStatusIcon`** (`packages/texra/src/ui/wa/statusIcons.ts`)
  names the provider-key status in the kit, for two settings components.
  Moving it needs a new module for ten lines; inlining it writes the
  configuration twice.
- **`pluginRowSwitchable`** (`packages/texra/src/ui/copy/plugins.ts`) is a
  rule in the copy module, but the module is the plugin row's reading for
  both hosts, and the web's separate Review button against the terminal's
  one key is a difference of controls, not of rule.
- **`logContextManagementEvent`**
  (`packages/harness/src/agent/trace/traceLogs.ts`) forwards for one caller,
  as every helper of that module does by design.
- **`jitteredExponentialBackoffMs`**
  (`packages/harness/src/utils/core/backoffSchedule.ts`) has one reader
  (`ModelRetryGate`), but `.agents/docs/refuted-candidates.json` pins its
  file and signature; its header's "polling loops" no longer exist.
  Landed 2026-12-06: the header names `ModelRetryGate` alone.
- **The hosts.** Clone, update checks, log sinks, plugins, settings, API
  keys, doctor, tasks, history and resume each go through one app or harness
  owner. The terminal title's own busy state
  (`packages/cli/src/chat/tui/terminalTitle.ts`) is scoped to the chat's
  runs where `sessionActivity` reads the whole service view. The CLI's
  enabled-model list orders differently from the settings tab's on purpose.
- **Two plugins read `process.env.PATH`**
  (`packages/texra/src/tools/agentCli/vendorPackages.ts`,
  `packages/texra/src/tools/setup/ProbeEnvironmentTool.ts`) where
  `whichOnExtendedPath` defaults to it; the first needs a `pathExt`
  parameter the helper lacks.
