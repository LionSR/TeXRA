# Responsibility audit: what the 2026-12-13 run left open

Date: 2026-12-13
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `2c47ab7`. Three read-only sweeps, cut by concern this time:
the three hosts against each other and the app's controllers, the
harness's text, path, file-kind and spawn handling, and the app's LaTeX,
tool and model code. The open items of
`2026-12-12-responsibility-audit-left-open.md` and the notes before it are
unchanged; items 4, 9, 11 and 19 of that note were read again and still
need the decision they name.

The problem the landed findings share: a rule has an owner, and a second
site decides it again by hand, with a different answer for some input.

Landed in the PR that adds this note, one commit each:

- **A command about a task names its project wherever it is printed.**
  `formatResumeCommand` (`packages/cli/src/runtime/resumeCommand.ts`) adds
  `--cwd` and `--source`. The one-shot notice, the headless fork rejection
  and the `history show` hints wrote the command by hand, so a hint printed
  under `--cwd` looked in the shell's project when pasted back, and three
  of them said `texra` under another program name. `taskCommand` builds
  each one now.
- **A LaTeX tool the probe finds is the tool that runs.** `probeCommand`
  (`packages/texra/src/utils/system/toolChecks.ts`) falls back to the
  launch `findCommand` resolves; `runTool` spawned the bare name only, so a
  tool every status surface reported installed failed as a run, and
  `latexmk` never fell back to `pdflatex`.
- **A commented-out `\criticize` is not a criticism**
  (`packages/texra/src/latex/criticismParser.ts`), by the comment rule
  labels, figures and bibliographies already read.
- **latexdiff requires a document environment the file reads**
  (`packages/texra/src/latex/latexdiff.ts`), as its bibliography check
  beside it does.
- **A skill switch is one read and write at a time on every surface.**
  `setSkillEnabled`
  (`packages/texra/src/controllers/settingsView/stateSettingWrite.ts`) left
  the serialization to its callers; the settings view held a lane and the
  terminal's Skills form did not.
- **A file that does not open is logged once** in the extension
  (`packages/extension/src/progressView/openFile.ts`).
- **A proposed edit is LF text whoever approves it**
  (`packages/harness/src/tools/approval/toolEditApproval.ts`). An edit the
  policy allowed passed the proposal raw, so CRLF content over a CRLF file
  was written with `\r\r\n`.
- **An email's SVG part is not attached as an image**
  (`packages/harness/src/tools/emlParser.ts`), as `read_file` reads an SVG
  as text; the `.eml` test reads the resolved path.

## Open

1. **A path stated to the model is escaped three ways.** The workspace
   lines (`packages/harness/src/agent/prompt/workspaceInfo.ts`) use
   `escapeTextStrict`, a skill's activation block and the child delivery
   (`packages/harness/src/skills/runtimeSkills.ts`,
   `packages/harness/src/agent/runtime/childDelivery.ts`) use `escapeText`,
   and the skill catalog line and the memory folder attribute
   (`packages/harness/src/agent/memory/memoryLayout.ts`) are raw. A project
   under `R&D/` reads `R&amp;D` in one block and `R&D` in the next, and a
   tool takes its input literally. Raw everywhere or escaped everywhere is
   the decision.
2. **`grep` names files in ripgrep's spelling.** Every other file tool
   shows `ToolPathResolution.display`
   (`packages/harness/src/tools/pathResolution.ts`); `grep`
   (`packages/harness/src/tools/grep.ts`) prints ripgrep's lines, so a
   match reads `./sub/a.txt` where `glob` says `sub/a.txt`, and an absolute
   path when the call's directory is not the workspace. Rewriting the
   prefix needs `--null` or `--json` output, which changes how the lines
   are counted and paged.
3. **`web_fetch` never asks whether the body is text**
   (`packages/harness/src/tools/web/WebFetchTool.ts`): a PDF or an image is
   decoded as UTF-8 and returned. `read_file` returns an attachment for the
   same bytes. Which media types it refuses, or attaches, is the call.
4. **"Is the file there" is asked with `lstat`, then the file is read
   through its links** (`packages/harness/src/tools/fileEditFlow.ts`,
   `packages/harness/src/tools/approval/approvedWrite.ts`,
   `packages/harness/src/tools/attachments.ts`). A dangling link reads as
   present and then fails as not found. Whether an agent's write goes
   through a dangling link is the decision; it is the same one as item 9
   of the 2026-12-12 note.
5. **An agent CLI turn's cost is decided outside `turnCost`, two ways.**
   The Claude Code turn records the SDK's dollar figure whatever the
   credential (`packages/texra/src/tools/agentCli/claudeAgent.ts`); the
   Codex turn records zero always
   (`packages/texra/src/tools/agentCli/codex.ts`). Neither names a usage
   route. What a delegated CLI's spend reads under a subscription is a
   product call.
6. **Preview cleanup looks beside the source and in `build/`**
   (`packages/texra/src/housekeeping/artifactFiles.ts`); the extension
   builds where LaTeX Workshop's `outDir` says
   (`packages/extension/src/frontend/latex/openBuild.ts`), so another
   `outDir` keeps every preview's files. The host that builds should hand
   its output directory to the cleanup.
7. **The `codex` description says it runs in the caller's working
   directory**; a call that continues a thread keeps the thread's own
   (`packages/texra/src/tools/agentCli/codex.ts`), while `claude_code`
   passes the caller's on every call. One rule for both, stated in both
   descriptions, is a prompt change.
8. **`texra models show` matches a name before the owner does**
   (`packages/cli/src/commands/models.ts`,
   `packages/cli/src/runtime/platform/cliConfig.ts`): the same two steps,
   no input found on which they differ.

## Checked and declined

- **Resuming a run with no saved configuration** (item 4 of the
  2026-12-12 note): the harness's decision
  (`packages/harness/src/agent/storage/continuation.ts`) does not refuse a
  run for a missing configuration alone, so the app's check is not a
  second copy of it.
- **The trust review's skill count** (item 11 of that note): the loader is
  in `packages/harness/src/skills/`, above the plugin manifest's layer, so
  the count cannot ask it without moving the validity rule down.
- **The sign-in presenters' failed "copy link"**: the desktop opens the
  browser first, so its different answer follows from the host.
