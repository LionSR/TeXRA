# Responsibility audit: what the 2026-12-14 run left open

Date: 2026-12-14
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `3eb2415`. Three read-only sweeps, cut by boundary this time:
the two GUI hosts against the app's window and settings controllers, the
harness's and app's shared modules (`common/`, `utils/`, `platform/`,
`telemetry/`, `model/`), and the terminal against the app and the
harness's session view. The open items of
`2026-12-13-responsibility-audit-left-open.md` and the notes before it are
unchanged.

The problem the landed findings share is the same as in the earlier notes.
A rule has an owner, and a second site decides it again by hand, with a
different answer for some input.

Landed in the PR that adds this note, one commit each:

- **A host capability's failure reaches the surface one way.**
  `hostAnswer` (`packages/texra/src/controllers/session/hostCallFailure.ts`)
  answers a `HostFailed` as a `Rejected` in its own words, logged once
  under its member. Before, the bridge answered it `Internal` ("failed
  inside TeXRA"), except for the three link opens that `openLink` mapped by
  hand. The desktop also showed a native dialog for its file opens, and the
  extension logged each failure twice. The transcript export now opens what
  it wrote with the window's `openPath` and `openExternal`, so
  `TranscriptExportOpenKind` and both hosts' export openers are gone.
- **A sign-in's transport flags read one way.** `loginTransportOf`
  (`packages/cli/src/runtime/models/loginOptions.ts`) reads `--device` and
  `--no-browser` for `/login` and `texra auth <plan> login` alike. The
  command used to let `--device` win where `/login` refused the pair.
  `signInCliSubscription` now resolves the transport and prints the start
  line itself, so the command prints it too.
- **Which LaTeX tools are TeX Live scripts is a catalog fact**
  (`texLiveScript`, `packages/texra/src/shared/constants/latexToolchain.ts`).
  Before, three hand lists decided it. `commandDirs` left out `texcount`
  and `latexdiff-vc`, and the resolver's Windows Perl list left out
  `texcount`.
- **The app's `latex/`, `telemetry/` and `housekeeping/` directories have
  one alias**, `@texra/*`, like every other app directory.
- **An unknown failure's words come from `toErrorMessage` alone.**
  `extractErrorMessage` is deleted. `failureIn` used to cut a `run.end`
  error off at its outermost message. Five callers each decided what an
  error with no words reads as, and the audio recorder unwrapped a
  `PlatformError` by hand.

## Open

1. **An ended one-shot run reads as "can continue" in the run listing**
   (`continuationOf`, `packages/harness/src/agent/storage/continuation.ts`,
   through `continuesFromRows` in
   `packages/harness/src/shared/session/runActions.ts`). `texra resume`
   refuses the same run (`oneShotResumeNotice`,
   `packages/cli/src/runtime/resumeCommand.ts`), and the follow-up gate
   refuses its messages
   (`packages/harness/src/agent/followUp/ToolUseFollowUp.ts`). The fix is
   to read `takesFollowUps` in `continuesFromRows`. That changes when the
   harness resumes a run: an interrupted headless run, and a report queued
   to one. This needs a decision on what resuming an ended one-shot run
   means.
2. **A run's model is named two ways.** `RunView.modelLabel`
   (`packages/harness/src/shared/session/sessionViewUpdate.ts`) drops the
   effort and mode that `modelSelectionLabel`
   (`packages/texra/src/shared/model/modelPicker.ts`) keeps. The result is
   that a child on `…@high+pro` reads `GPT 6.1 Sol` in the agent list and
   `GPT 6.1 Sol · High · Pro` on its proposal card. The label rule lives
   in the app, so the harness's script stage cannot ask it; moving
   `modelSelectionLabel` into `packages/harness/src/shared/model/` is the
   step.
3. **Model-written text is stripped of control sequences per print site.**
   `safeTerminalText` (`packages/cli/src/runtime/terminal/terminalText.ts`)
   has 36 callers, and the TUI's agent list, tasks form, resume form,
   status bar and `runProgressRenderer` paint labels raw. The choice is
   between stripping once where the session view writes the text and
   stripping at the TUI's row primitive.
4. **The `texra` program name is hard-coded in runtime hints**
   (`packages/cli/src/commands/tasks.ts`, `cliService.ts`, `cliConfig.ts`,
   `doctor.ts`, `models.ts`, `modelCommands.ts`). `taskCommand` names the
   program the user ran, but these hints do not. This matters only under
   the development build's other name.
5. **A file the settings view opens lands in another kind of tab** than
   one the window opens, in the extension:
   `packages/extension/src/settingsView/SettingsViewProvider.ts` opens a
   pinned text editor, while `openFile`
   (`packages/extension/src/progressView/openFile.ts`) runs `vscode.open`.
   On the extension, "open a folder" reveals it in its parent; on the
   desktop it opens the folder. Which one is meant is a product call.
6. **The build display re-checks what its callers guarantee**
   (`packages/extension/src/frontend/latex/openBuild.ts`,
   `packages/desktop/src/main/desktopPreviewHost.ts`). It checks that the
   file exists and has a non-LaTeX branch, but both callers in
   `packages/texra/src/controllers/approval/latexPreview.ts` hand it a
   `.tex` file they just wrote. The hosts also answer a missing file
   differently.
7. **The desktop diff view counts the change again**
   (`packages/desktop/src/main/desktopDiffHost.ts`), when the approval
   request already carries `addedLines`, `removedLines` and
   `firstChangedLine`. Its counts drift from the card's after a hand edit.
   It also never jumps to the first change.
8. **A welcome-page sign-in while settings load** is refused on the
   desktop (`packages/desktop/src/main/desktopHostRequests.ts`) and waited
   for in the extension (`packages/extension/src/extension.ts`).
9. **`ErrorLogData.rawMessage`**
   (`packages/harness/src/shared/schemas/errors.ts`) has no writer now. The
   schema field, its projection and its `ERROR_DETAIL_KEYS` entry can go
   with a row version bump for the error row.
10. **`formatError`'s 500-character cap** has four callers, while about 87
    sites write `${prefix}: ${toErrorMessage(e)}` by hand without a cap.
    The choice is to delete the cap or to apply it where a notice renders.
11. **Harness aliases share names with app directories**: `@model/*` and
    `@controllers/*` sit beside `packages/texra/src/model` and
    `packages/texra/src/controllers`. Renaming the harness's `controllers/`
    to what it holds (the session store) is the step.

## Checked and declined

- **`texra config show` and `/config` each read the settings rows**: the
  loop is four lines in each, with a different key spelling for each
  reader.
- **`pathToLocationIn`'s separator check**
  (`packages/harness/src/common/storage/fileLocation.ts`): it agrees with
  `escapesRoot` on every input, and has one caller.
