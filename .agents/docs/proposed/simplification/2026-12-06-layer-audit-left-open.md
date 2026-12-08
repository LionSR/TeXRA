# Logic in the wrong layer: what the 2026-12-06 audit left open

Date: 2026-12-06
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`0f62948`. It took the two items the
[2026-12-05 note](2026-12-05-layer-audit-left-open.md) left for a decision,
then ran two read-only sweeps with lenses the earlier ones used least: the
harness and `packages/llm` (a tool or plugin name tested in the runtime or
the store, a rule computed in two layers, a module whose readers all sit in
one other layer), and the app with the four hosts (a derivation at render
time, a rule decided per host, a directory that no longer holds what its
name says). #15393 was open; none of its files is touched here, so the
entries of the 2026-12-04 note this run closes are marked here, not there.

The PR that adds this note lands six findings, one commit each.

- **The caps over a run** (item 4 of 2026-12-04). `capsOver` left the
  `resources` tool for `packages/harness/src/agent/runtime/spendCap.ts` and
  reads the `ancestors` the session view states. The question the earlier
  notes left was whether a detached child still counts: `parentId` is
  cleared only when the launcher leaves the view, and then `launch.id`
  resolves to no run either, so the two walks never differed.
- **`texra history show` lists workspace files apart** (item 3 of
  2026-12-04). The detail carries `workspaceFiles` beside `files`, each
  path the one the `executions` tool takes, and the tool's retry with a
  `workspace/` prefix removed is gone. It changes the command's text and
  `--json` output.
- **A script's call the dispatcher skipped reads as skipped in the stage.**
  The `executions` tool's script read counted a call as skipped by its
  `tool.result` disposition or its result's name; the transcript's stage
  saw only the name, because the display row a call's result shows
  (`callCard`, `packages/harness/src/controllers/session/rowReader.ts`)
  dropped the disposition. A call a script left unfinished at its end read
  "failed" in the stage and "skipped" in the tool. The `tool.end` display
  row carries `skipped`.
- **The store's session key is the store's.** `SessionWorkspace` left
  `shared/session/` for `packages/harness/src/controllers/session/sessionWorkspace.ts`:
  its eight readers are there, and the webview graph its comment named
  provides it no longer.
- **A window's launch, drop and file write are the window's.**
  `controllers/mainView/` named a view that is gone; its two modules, read
  only by `openGuiWindow`, are `packages/texra/src/controllers/session/surfaceLaunch.ts`
  and `packages/texra/src/controllers/session/droppedFiles.ts`.
  `common/files/projectFileWrite.ts`, read only by `controllers/`, is
  `packages/texra/src/controllers/session/projectFileWrite.ts`.
- **`src/README.md`** listed directories the app no longer has.

## Open

Items 5 and 6 of the 2026-12-04 note and items 4 and 5 of the 2026-12-03
note stand as written. New:

1. **Which rows carry a run's spend is decided three times.** The store's
   `pricedUsage` (`packages/harness/src/controllers/session/projections.ts`)
   has a compiler-checked case per priced row kind; the run fold adds the
   same usages in its own handlers
   (`packages/harness/src/shared/session/turnRowHandlers.ts`,
   `packages/harness/src/shared/session/runState.ts`), and
   `packages/harness/src/agent/storage/runOwnership.ts` adds the label's.
   A new priced kind is three edits, one of them checked. Proposed:
   `pricedUsage` beside the row union, read by all three. Left because the
   fold's handlers take payloads, not rows, so the shared read needs a look
   at the fold's shape first.
   Landed 2026-12-07 in #15415: `pricedUsage` sits beside the row union
   and a run's end sums it; the run state carries no `usage`.
2. **A probe names the process's working directory.** Nine version and
   lookup probes pass `cwd: process.cwd()` to `executeCommand`
   (`packages/harness/src/agent/runtime/run/img.ts` four times,
   `packages/texra/src/utils/system/toolChecks.ts`,
   `packages/texra/src/utils/system/binaryResolver.ts`,
   `packages/texra/src/latex/overleafClone.ts`,
   `packages/texra/src/tools/agentCli/vendorPackages.ts`,
   `packages/texra/src/tools/agentCli/codexConfig.ts`), whose `cwd` is
   required so that no caller reads an ambient one, and which sets
   `PROJECT_DIR` from it. A desktop started from the Dock probes in `/`.
   One "runs in no project" form of the command would serve all nine; what
   directory that is, and whether the child sees `PROJECT_DIR`, is a
   decision, and the form is a new export of the `/node` entry.
   Landed 2026-12-08: `executeOutsideProject`
   (`packages/harness/src/utils/system/execUtils.ts`, exported from `/node`)
   runs in the system's temporary directory with no `PROJECT_DIR` or
   `PROJECT_NAME`, and all nine callers use it. The two version probes
   among them also share `probeVersion`, which owns what a probe's answer
   is.
3. **Whether a run shows its model is decided per surface.** The web run
   tab shows it for an agent run only
   (`packages/texra/src/ui/progress/components/RunTab.ts`); the terminal's
   run list for any child (`packages/cli/src/chat/tui/panes/SubagentList.tsx`),
   and its child header and Copy diagnostics whenever the view holds one.
   The view clears the model for a process run only
   (`packages/harness/src/shared/session/sessionViewUpdate.ts`), so a
   background script, which carries its parent's model, shows one in the
   terminal and none on the web. Clearing it in the view for a script run
   makes every surface agree; left because other readers of `run.model`
   (a child's inherited model) were not traced.
4. **The step asks "is the script tool offered" two ways.**
   `packages/harness/src/agent/runtime/loop/step.ts` tests `describe` on the
   tool contract in one place and `registry.has(SCRIPT_TOOL_NAME)` in two
   others; `packages/harness/src/tools/codemode/backgroundScript.ts` drops
   the script tool by name and every run-scoped tool by the bare plugin id
   `'run'`, which `packages/harness/src/agent/runtime/agentToolResolution.ts`
   writes and nothing reserves, so a plugin with that id would lose its
   tools in background scripts.
   Landed 2026-12-08: the step and `resolveStepTools` ask by
   `SCRIPT_TOOL_NAME`, never by `ITool.describe`, and the id is
   `RUN_TOOLS_PLUGIN` (`packages/harness/src/shared/schemas/offeredTools.ts`),
   which the plugin table refuses for a listed plugin.
5. **The run fold reads the `context` tool's result by its tool name**
   (`requestedEdits`, `packages/harness/src/shared/session/runFacts.ts`),
   decoding the untyped `value` the tool returns. A typed field on the
   result would be a stored-format change.
   Landed 2026-12-08: an executed result carries `contextEdit`
   (`packages/harness/src/shared/schemas/toolResult.ts`), which
   `resultFacts` reads; `requestedEdits` is gone and `tool.result` is at
   version 6. A `submit_output` result is marked `submitsOutput` the same
   way (version 7), so the run fold names no tool.
6. **Three readers of `view.order` treat a missing run three ways**: the
   web tabs drop it (`packages/texra/src/ui/progress/components/RunTabs.ts`),
   the terminal throws (`packages/cli/src/chat/tui/state/cliState.ts`),
   `/resume all` drops it. The view keeps `order` within `runs`, so one
   top-level-runs read would hold the rule.
   Landed 2026-12-07 in #15415: `topRuns` and `childRuns` beside
   `requireRun`.

## Checked and left

- **Item 5 of 2026-12-04 (enabling a model that cannot run yet)** is a
  product rule: the row the web disables is the one the terminal lets a
  person switch on. Nothing new was learned.
- **The default run label `'agent'`** is written in
  `packages/harness/src/effect/sessionPrograms.ts` and in
  `packages/harness/src/agent/runtime/delegation/AgentTool.ts`; a decoding
  default on the config would also change what a whitespace-only label
  stores.
- **`offered.includes('bash')`** in
  `packages/harness/src/agent/prompt/workspaceInfo.ts` names the tool by a
  literal; a constant for one reader adds an export and removes nothing.
- **The settings page's `appearance` section** is shown by a desktop
  attribute where the `vscode` section reads the snapshot
  (`packages/texra/src/ui/settings/SettingsApp.ts`); the same attribute
  also filters the desktop's pushes, so the host test stays either way.
- **Lenses that found nothing new**: app vocabulary in the harness, upward
  imports inside the harness, a tool reaching runtime internals, a
  per-host duplicate of a rule, `ui/` reaching controllers or Node, and
  the desktop's main and renderer split.
