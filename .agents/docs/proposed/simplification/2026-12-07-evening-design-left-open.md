# The largest design problems: what the 2026-12-07 evening sweep left open

Date: 2026-12-07
Status: proposed
Origin: the Monday 2026-12-07 evening core-and-architecture sweep, read on
`main` at `a25d059`. Its PR gives one owner to a run's failures, to a tool
call's failure text and stored result, and to an installed plugin's state.
It took items 1 and 2 of the run-lifetime and tool-call sections of
`2026-12-06-evening-design-left-open.md`, which records what is still open
there. The candidates below were checked against their producers and
readers, then held back for the reason given.

## A run's failures

1. **An existing run is refused with `AgentError` where every other refusal
   is `RunOpenRejected`** (`registrationRows`). The CLI's `executeCli`
   presents an `AgentError` and sends anything else to its crash path, so
   moving either way changes what a launch shows. This is the next step,
   with the CLI's presentation decided first.
2. **`openResume`'s and `resumeRun`'s error types are still wider than
   what a resume can fail with.** Narrowing them restates unions, and
   `executeAgent` adds `AgentOpeningError` anyway, so callers gain nothing
   until item 1 is done.

Checked and refused: merging `RunAdmissionClosed` into `RunStopped` (a
launch turns `RunStopped` into a `LaunchRefused`, and a resume turns it into
a refusal, so the merge changes behavior); `resumeRun`'s `refusalFor` catch
(it decides on part of the errors, and `catchIf` would compute the reason
twice).

## A tool call

1. **A call's input is decoded by its schema up to four times**: the hooks'
   `preToolUse`, the guard's rejection, `definition.card` and
   `defineTool.call`. Carrying the decoded input needs the semantics of a
   hook's rewrite designed first.
2. **A native plugin's `defineTool` tool that crashes is logged twice**, by
   `defineTool` and by the host's `hostRun`. Which of the two owns a crash
   log is decided with item 1.

## Installed plugins

1. **The listing of an unreadable plugin shows zeros.** This is item 2 of
   `2026-11-28-evening-design-left-open.md`, still open and doing harm:
   `plugin_manager list` (`listingLine`,
   `packages/harness/src/tools/PluginManagerTool.ts`) tells the model
   "skills 0; agents 0; … not trusted as it is" before the line that names
   the problem. A union for an unreadable plugin changes the CLI's `plugin`
   command, the settings row schema
   (`packages/texra/src/shared/settingsView/pluginMessages.ts`) and its
   rows (`packages/texra/src/controllers/settingsView/pluginRows.ts`), so
   it is a three-host change with UI copy.
2. **A native plugin's revision is decided in three places**: the loader's
   `rejected`, `previous` in `liveTools.ts`, and `pinStep`. Item 1 of the
   2026-11-21 note still holds: this needs a design pass.
3. **`plugin_manager enable` digests the plugin up to four times** (item 3
   of the 2026-11-28 note). Fixing it needs an option for one caller.

Checked and refused: `countSkills` against skill discovery's scan (the
layers forbid sharing, and one counts while the other loads); the hand
merge of withheld reasons and refused programs in `pluginCatalog.ts` and
`programRun.ts` (each takes a different set); the env key read in
`revisionKey` and `envKeyOf` (declined twice before, nothing new).
