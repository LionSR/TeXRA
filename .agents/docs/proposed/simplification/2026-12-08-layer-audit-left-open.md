# Logic in the wrong layer: what the 2026-12-08 audit left open

Date: 2026-12-08
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`0f17674`. The open items of the
[2026-12-07 note](2026-12-07-layer-audit-left-open.md) each need a
decision, so this run swept three lenses: host packages holding app
logic, rendering code deciding transcript facts, and infrastructure read
inside domain code.

The PR that adds this note lands three findings, one commit each. Their
theme: a fact the system layer already decides in one place was decided
again by the code above it.

- **A child process starts from `inheritedEnv`, on the command PATH.**
  The extended PATH is part of `inheritedEnv`, so the sox recorder and
  the Lean server stop wrapping it and the Claude and Codex agent CLIs,
  which did not, now get it; an MCP server's environment starts from it
  (so the requested approval policy stays out of it, as it does every
  other child's); `commandPath` names the PATH `whichOnExtendedPath`
  searches, and the setup probe and the agent-CLI lookup stop rebuilding
  it from `process.env.PATH`.
- **What counts as a model-access change has one owner**
  (`subscribeModelAccessChanges`, beside `modelPickerChanges`), where the
  terminal and the host snapshot each merged the same two signals.
- **A turn's cache-miss input is read one way** in
  `packages/harness/src/agent/runtime/run/pricing.ts`.

The sweep also found the home directory read raw past `homeDirectory`
(plugin `~` sources, hook `HOME`, the doctor's redaction, the Plugins
page, the desktop terminal); #15425, open the same morning, takes it.

## Open

1. **Image and PDF conversion sits in the run runtime.**
   `packages/harness/src/agent/runtime/run/img.ts` detects ImageMagick or
   GraphicsMagick and spawns `convert` and `identify`; it imports only
   utils and the logger, and its one reader, `mediaInput.ts`, is the run
   logic. It belongs in `utils/files/`. Left until #15424, which edits the
   file, lands, so the move does not conflict with it.
   Landed 2026-12-09: `packages/harness/src/utils/files/mediaConversion.ts`.
2. **The user's shell and the OS label are decided twice, with opposite
   precedence.** The system prompt
   (`packages/harness/src/agent/prompt/workspaceInfo.ts`) reads `ComSpec`
   on Windows and `SHELL` elsewhere; the setup probe
   (`packages/texra/src/tools/setup/ProbeEnvironmentTool.ts`) reads
   `SHELL` first on every platform. On Windows with Git Bash the two
   disagree. One `utils/system` reading would serve both; which shell is
   "the user's" on Windows is the decision.
   Landed 2026-12-09: `userShell` (`packages/harness/src/utils/system/envFlags.ts`),
   with the prompt's precedence; the OS label stays the prompt's own.
3. **The tool-row sections that repeat the header are decided per host,
   differently.** The web
   (`renderToolSections`,
   `packages/texra/src/ui/progress/formatters/logFormatters/toolFormatters/toolSections.ts`)
   drops a file section naming the header's path and an identifier the
   header quotes; the terminal (`isHeaderRedundantSection`,
   `packages/cli/src/chat/tui/panes/toolRenderers.tsx`) drops any file
   section without a line range and the unlabeled yaml and shell dumps.
   The model already rules on output (`rowOutput`,
   `packages/harness/src/shared/transcript/toolRowModel.ts`); a
   `restatesHeader` mark per section would hold the rule there. Left
   because merging the two rule sets changes what each host shows.
4. **The run tab's status priority differs from `runStatusKey`.**
   `packages/texra/src/ui/progress/components/RunTab.ts` counts a run
   waiting under a descendant as waiting and ranks it above
   `interrupted`; `packages/texra/src/shared/session/runStatusKey.ts`
   does neither. Whether a tab shows "waiting" for a descendant's request
   is the decision.
5. **The model a run is on next is read three ways.** The terminal's
   `/model` and status bar read `queuedModel ?? model`; the web composer
   (`packages/texra/src/ui/progress/components/SessionComposer.ts`) reads
   `model`, so it shows the old model until the loop applies a switch.
   Whether the picker shows the queued model is a UX call (it overlaps
   item 1 of the 2026-12-07 note).
6. **A per-plan rule outside the plan-row gates.**
   `packages/harness/src/model/computeModelOptions.ts` (`listedModels`)
   lists every model the ChatGPT subscription serves by naming
   `'chatgpt-subscription'`; a new session plan compiles without being
   asked. Whether other plans list their models is the decision; a field
   true for one row is not yet warranted.
7. **The tool-run sentence counts only `agent` as starting an agent.**
   `packages/texra/src/ui/progress/turnLayout.ts` (`clauseOf`) reads a
   `program` or `self` call as "used a tool", where the script stage
   (`CHILD_TOOLS`, `packages/harness/src/shared/transcript/scriptStage.ts`)
   counts all three. The wording of a program clause is the decision.
   Landed 2026-12-09: `startsChildRun` beside the script stage; a program
   or `self` call reads as "started an agent", as the stage counts it.

## Checked and left

- **The machine git environment** (`machineGitEnv`,
  `packages/harness/src/utils/system/git.ts`) starts from `process.env`,
  not `inheritedEnv`: a project's `.env` could name `GIT_DIR` or a helper
  the unsafe-key filter does not list, so moving it is a security call,
  not a cleanup.
- **The desktop terminal's environment**
  (`packages/desktop/src/main/desktopPtyHost.ts`) keeps the user's
  provider keys: it is the person's own shell.
- **A plugin hook's PATH fallback** (`/usr/bin:/bin` where PATH is unset,
  `packages/harness/src/common/plugins/pluginHooks.ts`) is the hook's
  minimal environment by design; the pin check refuses that case.
- **Lenses that found nothing new**: provider names or model ids matched
  outside `packages/llm`, raw `node:fs` or `child_process` in the run
  runtime, and host request tables, sign-in and window titles (each
  differs per host on purpose).
