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

   _Landed 2026-12-08: a refusal of a run's opening is one
   `LaunchRefused` wherever it is raised (`RunOpenRejected` is gone; a run
   that exists, a declared tool this build lacks and a program no plugin
   registers are refusals too), the session passes the registry's
   refusals (`RunStopped`, `RunLive`, `RunAdmissionClosed`) to hosts as
   one, and `executeCliConfig` presents the session's `LaunchError` as
   every host does, only a `RunFailure` reaching its crash handler.
   `AgentError` and `ProgramNotRegistered` are deleted (a plugin agent's
   failure is a `ToolError`)._

2. **`openResume`'s and `resumeRun`'s error types are still wider than
   what a resume can fail with.** Narrowing them restates unions, and
   `executeAgent` adds `AgentOpeningError` anyway, so callers gain nothing
   until item 1 is done.

   _Checked 2026-12-08 and left: with item 1 landed, `resumeRun`'s
   annotation (`AgentOpeningError | RunAdmissionClosed`) is already what
   is left after its catches, and `openResume`'s own narrower set is
   absorbed by `executeAgent`'s `AgentOpeningError`, so narrowing deletes
   no code._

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

   _Landed 2026-12-09: the dispatch reads a call's input once
   (`readCallInput`, `packages/harness/src/agent/runtime/loop/toolGuard.ts`:
   the tool's schema, else a JSON object for a JSON-Schema-only tool) and
   the replay check, the hooks, the guard, the card and the body take that
   reading. A hook's rewrite is a new input, read once more by the guard,
   and that reading is what the prompt, the card and the body get; what a
   hook sees is unchanged. `ITool.call` takes the decoded input and
   `defineTool` decodes nothing. Script calls go through the same
   dispatch, and the script's host functions read only their own
   arguments. An invalid input to a native plugin's tool now reads as the
   dispatch writes it for every tool, without the plugin's name._

2. **A native plugin's `defineTool` tool that crashes is logged twice**, by
   `defineTool` and by the host's `hostRun`. Which of the two owns a crash
   log is decided with item 1.

   _Landed 2026-12-08: a crash is logged by the code that turns the defect
   into the call's error text, through one rule (`logCrash`,
   `packages/harness/src/tools/core/result.ts`): the dispatch for every
   tool whose defect reaches it, and `hostRun` for a native plugin's tools,
   whose text names the plugin. `defineTool` logs nothing._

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
   Landed 2026-12-08: `PluginListing` and the settings row are a union of
   a plugin read now and an unreadable one with its problem and no counts;
   the tool, the CLI's `plugin` command, the row builder and the row copy
   each branch once.
2. **A native plugin's revision is decided in three places**: the loader's
   `rejected`, `previous` in `liveTools.ts`, and `pinStep`. Item 1 of the
   2026-11-21 note still holds: this needs a design pass.
   Landed 2026-12-09: the catalog's read is the one owner. It takes how a
   native plugin is brought up (`ProcessCatalog.read(bringUp)`: a step's
   process and session layers, nothing for a launch or an install-record
   change), keeps the revisions whose layers failed (`refused`) beside
   `previous`, reads again past one, and publishes a table only once every
   native plugin in it is up. The loader's `rejected` and `reject`,
   `ProcessCatalog.layerFailed` and `pinStep`'s loop are gone. Checked and
   refused: dropping `previous` for every revision this process loaded (a
   third revision would stand in where none does now), and carrying the
   stand-in on `ToolTable` for `plugin_manager list`'s "trusted now, did
   not load" line (a `/plugins` change; the tool reads the in-use revision
   from the table and the trusted one from the trust record, two owners,
   not a copy).
3. **`plugin_manager enable` digests the plugin up to four times** (item 3
   of the 2026-11-28 note). Fixing it needs an option for one caller.
   Landed 2026-12-08: the tool reads the plugin once
   (`readRecordedPlugin`) and enables that read (`enableAsRead`), handing
   it in as not trusted when its native-code rule asks; the read is the
   option. `InstalledPlugins.review`, whose one caller was the tool, is
   gone.

Checked and refused: `countSkills` against skill discovery's scan (the
layers forbid sharing, and one counts while the other loads); the hand
merge of withheld reasons and refused programs in `pluginCatalog.ts` and
`programRun.ts` (each takes a different set); the env key read in
`revisionKey` and `envKeyOf` (declined twice before, nothing new).

Also landed 2026-12-08: a plugin review is the `pluginTrust` request's
data (`PluginReview` gone), and `texra plugin show` and `install` read
and digest only the plugins they print (`InstalledPlugins.list` takes
names, as `update` does). Checked and refused then: carrying why a plugin
is not trusted out of `readNow` (only the load's withheld reason reads
it; the other three readers branch two ways). Left open: `plugin_manager
list` does not say that a plugin shipping LSP servers cannot be enabled,
where the CLI and the settings row do.
