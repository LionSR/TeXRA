# Confused or overlapping responsibilities: open items

Date: 2026-12-15
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
which compares the hosts, the app, the harness and llm for a rule that has
an owner and is decided again at a second site. It covers the runs of
2026-11-15 and of 2026-11-19 to 2026-12-15. This note replaces the daily
notes of that audit, whose text is in git history; each item below was
checked against the tree when the notes were merged, and the ones already
done or whose code is gone were left out.

## Open

Every item is one rule with two or more deciders that give different
answers for some input. Within a topic, the items that need no decision
come first.

### Paths, files and the workspace

1. **A relative path in an `agent` or program call resolves against the
   workspace**, while every file tool resolves against the run's working
   directory. `absoluteWorkspacePath`
   (`packages/harness/src/agent/runtime/delegation/inputFields.ts`) joins
   `SessionRoots.workspace`; the relative spelling is stored for the child
   and read again against the workspace in
   `packages/harness/src/agent/runtime/loop/runLoop.ts`
   (`sourceLocationUnder`). A run with a working directory that passes
   `mediaFiles: ['figs/a.png']` attaches the main checkout's copy. The fix
   resolves with `resolveToolPath` and hands the child the absolute path.
   It changes what a run config stores, so it wants its own PR.
2. **With no folder open, a relative path has two rules.**
   `pathToLocationIn`
   (`packages/harness/src/common/storage/fileLocation.ts`) resolves it
   against the process's working directory; the tool path resolver
   (`packages/harness/src/tools/pathResolution.ts`) and the delegated input
   files fail it with "Workspace path is not available." The second is the
   repository's rule (no ambient fallback). `pathToLocationIn` is
   synchronous, and its callers in
   `packages/harness/src/agent/runtime/run/mediaInput.ts` would turn a
   throw into a defect, so they need a typed failure first.
3. **Lean's file-URI decoder keeps `fileURLToPath`** (`fileUriToPath`,
   `packages/texra/src/tools/lean/direct/leanServer.ts`), where the hosts
   decode a `file:` URL with `filePathOfFileUrl`. Its result is compared
   with paths in native form, so the comparison has to be normalized before
   it moves to the shared decoder (forward slashes).
4. **`executions` validates a run-relative path beside `runEntryUnder`**
   (`assertNoParentTraversal`,
   `packages/harness/src/tools/pathResolution.ts`, one caller in
   `packages/harness/src/tools/ExecutionsTool.ts`). The owner
   (`packages/harness/src/common/storage/storageLayout.ts`) also rejects a
   symlinked entry, and the executions read follows the workspace-mirror
   links today. Decision: should `executions` reject a linked entry, when
   `listRunGeneratedFiles` lists them?
5. **Two answers to "is this path inside the workspace".** `relativeToRoot`
   (`packages/harness/src/utils/system/nodeWorkspace.ts`) answers inside
   when the typed spelling or the resolved spelling is inside; it underlies
   `workspaceRelativePath` and `pathToLocationIn`. `resolveToolPath`
   (`packages/harness/src/tools/pathResolution.ts`) answers outside when
   the resolved path leaves the root. Through a symlink to `/etc`, the drop
   planner and the task's files
   (`packages/texra/src/controllers/session/taskFiles.ts`) accept a file
   the tools treat as external. Which answer holds is a security call.
6. **A file that may not exist is located two ways, and a dangling link
   reads as present.** `canonicalizePath`
   (`packages/harness/src/utils/files/canonicalPath.ts`) follows a dangling
   link, while the write lane's `realPathOf`
   (`packages/harness/src/utils/files/fileWriteLane.ts`) climbs to the
   parent, so a write through such a link takes another lane. The edit and
   attach paths ask "is the file there" with `lstat`
   (`entryExists`, `packages/harness/src/utils/files/fsEntryExists.ts`,
   read by `packages/harness/src/tools/fileEditFlow.ts`,
   `packages/harness/src/tools/approval/approvedWrite.ts` and
   `packages/harness/src/tools/attachments.ts`) and then read through the
   link, so a dangling link reads as present and fails as not found.
   Decision: whether an agent's write goes through a dangling link.
7. **A PreToolUse hook's absolute `file_path` is computed by hand**
   (`packages/harness/src/agent/runtime/loop/hooks.ts`: `path.resolve` over
   the run's working directory, or `''` with none). `resolveToolPath`
   follows a symlink out of the root and fails with no root; the hook sees
   the lexical path. Decision: should a hook see the physical path? Claude
   Code shows the lexical one.
8. **A workspace has two identity keys.** `canonicalizeWorkspaceRoot`
   (`packages/harness/src/utils/system/nodeWorkspace.ts`, which keeps the
   case as typed) keys sessions, desktop projects and the service's
   sessions. `storageIdentity`
   (`packages/harness/src/platform/defaults/workspaceStorage.ts`, which
   uses the native realpath, lower case on Windows) keys the storage
   directory. On a case-insensitive volume, `~/Paper` and `~/paper` are two
   sessions over one store. The fix derives one key from `storageIdentity`.
   It is not reproduced, and it changes the desktop's project records.
9. **Whether the filesystem ignores case is decided two ways.**
   `packages/texra/src/housekeeping/artifactFiles.ts` says Windows and
   macOS;
   `packages/extension/src/frontend/system/unhandledRejectionSurface.ts`
   says Windows only. Whether macOS counts is the call.
10. **"Is this an office document" is two lists.** `OFFICE_EXTENSIONS` and
    `OFFICE_MIME_TYPES` (`packages/harness/src/utils/files/mimeUtils.ts`):
    `read_file` reads both, and the app's file tree
    (`packages/texra/src/controllers/session/workspaceFileRequest.ts`)
    reads the extensions only. `slides.pps` is a document to one and text
    to the other. The choice is which list stays.

### What a tool returns to the model

11. **`grep` names files in ripgrep's spelling.** Every other file tool
    shows `ToolPathResolution.display`
    (`packages/harness/src/tools/pathResolution.ts`); `grep`
    (`packages/harness/src/tools/grep.ts`) prints ripgrep's lines, so a
    match reads `./sub/a.txt` where `glob` says `sub/a.txt`, and an
    absolute path when the call's directory is not the workspace. Rewriting
    the prefix needs `--null` or `--json` output, which changes how the
    lines are counted and paged.
12. **`web_search` and Loogle ignore a project's `.env` proxy.**
    `scopedOkClient` (`packages/harness/src/tools/timeouts.ts`) uses the
    process dispatcher; `web_fetch`
    (`packages/harness/src/tools/web/WebFetchTool.ts`) builds `proxyAgent`
    from the project environment.
13. **A heading mark on a first line is stripped by two patterns.**
    `planSummaryLine` (`packages/harness/src/shared/schemas/plan.ts`) and
    the skill loader (`packages/harness/src/skills/skillLoader.ts`) each
    take the first non-blank line and remove its heading mark with their
    own pattern, beside `firstLine`
    (`packages/harness/src/utils/text/stringUtils.ts`). One pattern has to
    be chosen.
14. **"This text was cut" has two spellings left outside the rule.** A text
    a model or a log reads carries `elidedNote`'s
    `[... N characters elided ...]`
    (`packages/harness/src/utils/text/appendTail.ts`), and a one-line
    preview ends with `…`. The log sink's annotation cap
    (`packages/harness/src/logger/logSink.ts`, `… [truncated]`) cannot
    import the text helpers under the layer order: the note moves below the
    logger, or the cap above it. The subagent follow-up
    (`packages/harness/src/shared/subagentFollowup.ts`) cuts a child's
    response by lines and says where the rest is; it moves only with a
    decision on whether lines or characters are the unit there.
15. **`glob` and `grep` cover different files.** `glob` applies the
    harness's ignore files only and lists dot-entries
    (`packages/harness/src/tools/gitignore.ts`). `grep` passes the same
    files to ripgrep but leaves its defaults on, so it skips dot-entries
    and applies nested `.gitignore`, `.ignore` and `.rgignore` files.
    `.github/workflows/ci.yml` is listed by one and not searched by the
    other. Decision: which direction wins. It is one flag either way.
16. **Which files `read_file` attaches and which attachments a model
    receives are decided apart.** `getAttachmentConfig`
    (`packages/harness/src/tools/ReadTool.ts`) attaches office documents,
    and `storedMediaPart`
    (`packages/harness/src/agent/runtime/run/mediaInput.ts`) has no branch
    for them, so the result says the document was attached and the model
    gets a note that it takes none. Audio is the reverse: `read_file`
    decodes it as text, where `storedMediaPart` would deliver it. The
    executions file read decodes a PDF or an image as text. The set belongs
    beside `storedMediaPart`. It changes what a model reads, and whether an
    office document is extracted or rejected is a product call.
17. **`web_fetch` never asks whether the body is text**: a PDF or an image
    is decoded as UTF-8 and returned, where `read_file` returns an
    attachment for the same bytes. Which media types it rejects, or
    attaches, is the call.
18. **A path stated to the model is escaped three ways.** The workspace
    lines (`packages/harness/src/agent/prompt/workspaceInfo.ts`) use
    `escapeTextStrict`, a skill's activation block and the child delivery
    (`packages/harness/src/skills/runtimeSkills.ts`,
    `packages/harness/src/agent/runtime/childDelivery.ts`) use
    `escapeText`, and the skill catalog line and the memory folder
    attribute (`packages/harness/src/agent/memory/memoryLayout.ts`) are
    raw. A project under `R&D/` reads `R&amp;D` in one block and `R&D` in
    the next, and a tool takes its input literally. Raw everywhere or
    escaped everywhere is the decision.
19. **Two dollar formats reach a model.** `formatCostUsd` (three decimals)
    reports a child's cost, and `formatSpendUsd`
    (`packages/harness/src/agent/runtime/spendCap.ts`, four significant
    digits) reports the cap, so $0.0004 reads "$0.000" in one and "$0.0004"
    in the other. Which format wins changes model-facing text.
20. **"The first sentence" is cut two ways.** Code-mode discovery
    (`packages/harness/src/tools/codemode/declarations.ts`) stops at a
    newline; the delegation card
    (`packages/texra/src/ui/copy/delegationApproval.ts`) collapses
    whitespace first. One agent description gets two summaries, and the
    first is model-facing.
21. **A program's run is `task` in the `executions` listing and `agent` in
    the history query's `runs.kind`**
    (`packages/harness/src/agent/runtime/historyQuery/views.ts`). Changing
    either changes a documented model-facing contract.
22. **`update_config` writes a setting past `applyStateSettingUpdate`**
    (`packages/texra/src/tools/setup/ConfigTools.ts`,
    `packages/texra/src/controllers/settingsView/stateSettingWrite.ts`): no
    open-folder guard, and it spells the `texra.` namespace beside
    `config.catalog.namespace`, which the same file reads. The owner takes
    no `target`, so one of the two changes shape first.

### Runs, delegation and the session view

23. **A failed record read becomes a rejection twice.** `deriveContinuation`
    (`packages/harness/src/agent/storage/continuation.ts`) and `refusalFor`
    (`packages/harness/src/agent/runtime/resumeRun.ts`) both branch on
    `unusableRows`; only the first carries the cause on
    `unusableCheckpoint`. One reader needs the call on whether a resume's
    rejection carries it.
24. **A run's tool calls are counted by two rules.** `RunState.toolCalls`
    (`packages/harness/src/shared/session/runFacts.ts`) counts results that
    were not skipped and feeds the awaiting `agent` card's progress phrase;
    `RunView.toolCalls`
    (`packages/harness/src/shared/session/sessionViewUpdate.ts`) counts
    finished transcript rows and feeds the terminal's subagent list. A call
    cut short by the run's end, or a skipped call that opened a card, is in
    one count only. Whether such a call counts is the decision.
25. **A child run's duration has two clocks.** The script card
    (`packages/harness/src/shared/transcript/scriptStage.ts`) measures from
    first launch to last row; the delivery
    (`packages/harness/src/agent/runtime/deliveryEnvelope.ts`) reports the
    last activation with `formatWallTime`. A child resumed an hour later
    reads 1h on one and seconds on the other.
26. **An estimate becomes tokens two ways.** `rangeOf`
    (`packages/harness/src/agent/runtime/run/compaction.ts`) scales the
    character estimate by the provider's last count; `contextTokens`
    (`packages/harness/src/agent/runtime/run/contextTokens.ts`) and the
    `context` tool use it raw after an edit. Keeping the last counted ratio
    on the run state is a design change to the state.
27. **What a delegated child is called has four deciders.** The `label`
    input (`packages/harness/src/agent/runtime/delegation/inputFields.ts`)
    is documented as "its card's title and its run's name". The runtime
    (`packages/harness/src/agent/runtime/delegation/AgentTool.ts`) names a
    program's run after the program and a plugin agent's after
    `<plugin>:<name>`, ignoring `label`; `self()`
    (`packages/harness/src/tools/codemode/SelfTool.ts`) uses the parent's
    label. The script card
    (`packages/harness/src/shared/transcript/scriptStage.ts`) shows `label`
    first, the tool card
    (`packages/harness/src/shared/transcript/toolRowSections.ts`) shows the
    program's name or `label ?? agentName`, and the in-flight preview
    (`packages/harness/src/shared/tools/toolInputPreview.ts`) has no
    `agentName` case, so an unlabelled plugin-agent call previews its
    prompt. Decision: either `label` names the run for every child kind, or
    the field's description says it titles the card only. One name function
    under the three display sites follows from that answer, not before it.
28. **An ended one-shot run reads as "can continue" in the run listing**
    (`continuationOf`, `packages/harness/src/agent/storage/continuation.ts`,
    through `continuesFromRows` in
    `packages/harness/src/shared/session/runActions.ts`). `texra resume`
    rejects the same run (`oneShotResumeNotice`,
    `packages/cli/src/runtime/resumeCommand.ts`), and the follow-up gate
    rejects its messages
    (`packages/harness/src/agent/followUp/ToolUseFollowUp.ts`). The fix
    reads `takesFollowUps` in `continuesFromRows`. That changes when the
    harness resumes a run: an interrupted headless run, and a report queued
    to one. It needs a decision on what resuming an ended one-shot run
    means. (`.agents/docs/refuted-candidates.json` records why the listing
    keeps `continuesFromRows` and does not read the view's actions; this
    item changes the rule, not its reader.)
29. **Whether a run counts as running has two answers.** The harness's
    `isLive` (`packages/harness/src/shared/session/sessionView.ts`), which
    every count reads, excludes a held run idle between turns. The app's
    `runSection` (`packages/texra/src/shared/session/runStatusKey.ts`)
    files the same run under "Running" with the status word "Idle", and a
    held run before its first activation is counted but listed under
    "Recent". Reading `isLive` would move a conversation between "Running"
    and "Recent" at every turn in the tab strip and the terminal's run
    tree. Decision: whether the section follows the count, or a list
    section is meant to stay put across turns.
30. **The rail's unseen mark reads an outcome only** (`isRunUnseen`,
    `packages/texra/src/shared/session/surface.ts`), so a conversation that
    answered and waits is announced but not marked. Decide whether the mark
    follows the attention rule.

### Models, plans, credentials and cost

31. **A missing Anthropic cache count is unknown in the usage and zero in
    the cost** (`packages/llm/src/api/anthropicMessages.ts`,
    `packages/llm/src/models/turnCost.ts`).
32. **The list of models a person can enable is ordered twice**
    (`packages/cli/src/runtime/models/enabledModels.ts`,
    `packages/texra/src/controllers/settingsView/modelSelection.ts`), over
    the one catalog, with two sort orders.
33. **`packages/llm/src/errors.ts` also holds the plan catalog**
    (`PLAN_ROUTES`, `PlanRoute`, `BillingRoute`) and the
    background-operation identity (`RemoteOperationSchema`), because
    `ModelError.quota` needs the plan route's schema. A plan module that
    `errors.ts` imports would make each file say one thing. About eleven
    import lines; do it with the change that makes a subscription plan one
    table row, which rewrites the same table.
34. **"Is this plan on?" has three deciders.** The harness decides it in
    `packages/harness/src/model/modelSettings.ts` (the `on` table behind
    `route.plans`). The app decides it again in `subscriptionOn`
    (`packages/texra/src/shared/model/subscriptionAuthStatus.ts`),
    `readModelAccessStatus`
    (`packages/texra/src/controllers/modelAccess/modelAccessPreference.ts`)
    and `packages/texra/src/model/setupCredentialAccess.ts`. With the Kimi
    Code preference on and its key removed, the harness treats the plan as
    off and bills the per-token Moonshot key, while `/login` shows
    "preferred · key required". Decision first: should a key plan without
    its key fail the bind, as a session plan without its sign-in does? The
    surfaces reading the harness's decided set is safe either way.
35. **The ChatGPT account's model list is checked by the picker only**
    (`packages/harness/src/model/computeModelOptions.ts`). A mid-run switch
    or a resume to a model the account does not list is accepted
    (`acceptSwitch`,
    `packages/harness/src/agent/runtime/modelAccess/routeDecision.ts`) and
    fails later with the vendor's words. Moving the check into the route
    decision adds a network read to bind and switch.
36. **A billing route's name has three writers.** In
    `packages/texra/src/ui/copy/modelAccess.ts`, `PLAN_NAMES` reads a coding
    plan's preference title ("Kimi Code subscription") and `usageRouteBadge`
    its display name ("Kimi Code"), and the badge writes the ChatGPT
    subscription's label as a literal. `cliModelStatus`
    (`packages/cli/src/runtime/models/modelAccess.ts`) lower-cases every
    label, so `texra models list` prints "chatgpt subscription". One name
    per route means choosing between the two Kimi names, and the
    tab-separated `models list` column is read by scripts.
37. **Plan and key preference status is worded three ways.**
    `packages/cli/src/runtime/models/modelAccessRoute.ts` ("On · sign in
    required"), `formatModelPreferenceLine` in
    `packages/cli/src/chat/tui/apiStatus.ts` ("preferred · sign in
    required", and it drops a route that is off and has no key), and
    `packages/texra/src/ui/settings/components/profile/SubscriptionSection.ts`.
    So `/login` and `/login status` word one preference two ways. This is a
    copy decision.
38. **OAuth expiry, transient statuses and revocation are decided per
    provider.** ChatGPT requires `expires_in` and ignores the token's `exp`;
    xAI defaults it and prefers `exp`
    (`packages/llm/src/oauth/chatgpt/chatgptProvider.ts`,
    `packages/llm/src/oauth/xai/xaiProvider.ts`). `oauthTokenErrorKind`
    (`packages/llm/src/oauth/oauthRequest.ts`) calls a 404 transient while
    the revocation retry asks `isRetryableStatus`. Revocation is written
    twice, with a retry and 30 s for ChatGPT and no retry and 5 s for Grok.
    `.agents/docs/refuted-candidates.json` records why xAI's default expiry
    stays in its own schema; the status and revocation rules are not
    covered there.
39. **MiniMax sends a temperature on a thinking request**
    (`packages/llm/src/api/responsesConfiguration.ts`), where every other
    row reads `controls.temperature`. It needs the provider's own answer.
40. **The Claude Code launch prefers the environment's Anthropic key, the
    credential owner the stored one**
    (`packages/texra/src/tools/agentCli/claudeAgentConfig.ts`,
    `packages/llm/src/providers/credentials.ts`), and the status line
    reports the owner's answer.
41. **An agent CLI turn's cost is decided outside `turnCost`, two ways.**
    The Claude Code turn records the SDK's dollar figure whatever the
    credential (`packages/texra/src/tools/agentCli/claudeAgent.ts`); the
    Codex turn records zero always
    (`packages/texra/src/tools/agentCli/codex.ts`). Neither names a usage
    route. What a delegated CLI's spend reads under a subscription is a
    product call.
42. **The two agent CLIs end a failed turn on two channels.** Claude Code
    returns `failure`; Codex fails with a `ToolError`. A failed Codex turn
    reports no usage, so no spend is lost, but its delivery drops the thread
    id a later call continues with.
43. **The `codex` description says it runs in the caller's working
    directory**; a call that continues a thread keeps the thread's own,
    while `claude_code` passes the caller's on every call. One rule for
    both, stated in both descriptions, is a prompt change.
44. **`texra setup` and the GUI's setup assistant start the same agent
    differently.** The GUI
    (`packages/texra/src/controllers/onboarding/setupLaunch.ts`) picks a
    setup model and sends a first instruction; the terminal
    (`packages/cli/src/chat/tui/runChatTui.tsx`) uses the chat default and
    sends none.

### Plugins, skills, hooks and child processes

45. **`CLAUDE_CONFIG_DIR` and `CODEX_HOME` move the session history read,
    not the skill folders**
    (`packages/texra/src/controllers/onboarding/agentHistoryProjects.ts`,
    `packages/harness/src/skills/skillSources.ts`).
46. **`ENTRY_TOOLS` names the entry agent's tools by hand**
    (`packages/texra/src/agent/entryAgent.ts`); a renamed tool drops out of
    the entry agent silently.
47. **How long an exited child's pipes are waited for differs.** A hook
    passes `drainGrace`
    (`packages/harness/src/common/plugins/pluginHooks.ts`) to `runProcess`
    (`packages/harness/src/utils/system/execUtils.ts`); a command and git
    wait for the pipes, so a command that exits 0 while a process it
    started still holds its output is not read as failed. One bounded wait
    for all three would change that answer.
48. **A credential-looking variable name is three patterns**: the MCP
    spawn's (`packages/harness/src/tools/mcp/mcpServer.ts`) and the two in
    `packages/harness/src/logger/redaction.ts`. Sharing the wider one
    redacts more log text, which is a call.
49. **An outside file is pinned by content for a hook and by size and mtime
    for an MCP server**
    (`packages/harness/src/common/plugins/pluginHooks.ts`,
    `packages/harness/src/common/plugins/pluginDigest.ts`). Which rule wins
    is a security call.
50. **`texra plugin list` names a plugin and its contents by hand**
    (`formatPluginList`, `packages/cli/src/commands/plugin.ts`) beside
    `pluginRowName` and `pluginRowSummary`
    (`packages/texra/src/ui/copy/plugins.ts`), which the GUI and `/plugins`
    read. It shows zero counts and other nouns. Scripts may read its text.
51. **`TEXRA_DESKTOP_HEADLESS` accepts only `1`**
    (`packages/desktop/src/main/desktopPresentation.ts`), where `envFlag`
    (`packages/harness/src/utils/system/envFlags.ts`) also takes `true`. It
    is read synchronously at module load, and `envFlag` is an Effect whose
    value rule (`isEnvFlagValueOn`) is file-local, so the rule would have
    to be exported in a synchronous form. Serving the flag from the
    desktop's runtime is recorded as rejected in
    `.agents/docs/refuted-candidates.json`.

### The terminal

52. **The terminal says an unreachable service twice.** `linkCliService`
    (`packages/cli/src/runtime/platform/cliService.ts`) prefixes the link's
    reason, prints it and fails with the prefixed text;
    `packages/cli/src/commands/resumeRun.ts` and
    `packages/cli/src/chat/tui/runChatTui.tsx` then wrap that in
    `runsHereOnlyMessage`. Some of the link's reasons are whole sentences
    and some are fragments
    (`packages/texra/src/controllers/server/client.ts`), so the reasons want
    one form before the prefix goes. `resumeRun`, the TUI and
    `openProjectSession` also show the banner for a `none` failure, which
    the link documents as nothing to say.
53. **The `texra` program name is hard-coded in runtime hints**
    (`packages/cli/src/commands/tasks.ts`,
    `packages/cli/src/runtime/platform/cliService.ts`,
    `packages/cli/src/runtime/platform/cliConfig.ts`,
    `packages/cli/src/commands/doctor.ts`,
    `packages/cli/src/commands/models.ts`,
    `packages/cli/src/chat/tui/commands/handlers/modelCommands.ts`).
    `taskCommand` names the program the user ran; these hints do not. It
    matters only under the development build's other name.
54. **`texra models show` matches a name before the owner does**
    (`packages/cli/src/commands/models.ts`,
    `packages/cli/src/runtime/platform/cliConfig.ts`): the same two steps,
    and no input was found on which they differ.
55. **The terminal title decides session activity itself.**
    `packages/cli/src/chat/tui/terminalTitle.ts` counts this terminal's
    root runs and a launch in flight. `sessionActivity`
    (`packages/harness/src/shared/session/sessionView.ts`) counts every run
    in the view. In service mode the view also holds other terminals' runs
    and the terminal's own scope is deliberate, so the fix is a scoped form
    of the owner, not a swap.
56. **The chat's model after a resume or a fallback is reported wrongly.**
    A `/resume` inside a chat adopts the stored run's model as `history`
    (`packages/cli/src/chat/chatSessionController.ts`); a model that can no
    longer run is said nothing about until the turn fails. At startup,
    `packages/cli/src/chat/tui/runChatTui.tsx` reports the first
    candidate's reason as the model source even when
    `selectCliRunnableModel` fell back to another, because that function
    returns the model and a notice, not the reason the choice ended on.
57. **Model-written text is stripped of control sequences per print site.**
    `safeTerminalText` (`packages/cli/src/runtime/terminal/terminalText.ts`)
    has dozens of callers, and the TUI's agent list, tasks form, resume
    form (`packages/cli/src/chat/tui/forms/ResumeListForm.tsx`), status bar
    and `runProgressRenderer` paint labels raw. Ink drops OSC sequences in
    rendered text, which is why the forms were left. The choice is between
    stripping once where the session view writes the text and stripping at
    the TUI's row primitive.
58. **`/status` says the effort twice** when a selection names one: in the
    `model:` line and the `reasoning:` line beside it
    (`packages/cli/src/chat/tui/sessionStatus.ts`). Which line stays is a
    copy decision.
59. **Whether a command may prompt is decided per command.**
    `packages/cli/src/commands/clone.ts` requires an interactive mode and
    text output, `packages/cli/src/runtime/pruneStorage.ts` the mode alone,
    `packages/cli/src/runtime/platform/updateChecker.ts` its own terminal
    test. The call: whether a non-text output format forbids a prompt.
60. **The reader and `/tasks` keep a denser blank-row rule**
    (`packages/cli/src/chat/tui/state/transcriptLines.ts`) than the
    scrollback's per-kind margins
    (`packages/cli/src/chat/tui/panes/transcriptEntryLayout.ts`). The
    denser rule is deliberate; whether it stays is a design call.
61. **`history delete <prefix>` deletes by a unique prefix**, as every
    other id argument reads one. If a deletion should require the full id,
    `runHistoryDelete` (`packages/cli/src/commands/history.ts`) is the one
    place to say so.
62. **`texra history list`'s JSON entry carries `inputBasename` and
    `description`** (`packages/cli/src/runtime/history.ts`), which no
    surface reads now that rows are titled by `title`. Scripts read that
    output (`docs/guide/texra-cli.md`), so dropping them is a contract
    change.
63. **A silenced instruction notice still prints in the terminal.**
    `packages/texra/src/controllers/session/windowNotices.ts` checks the
    global `instruction.<key>` flag; the CLI's two handlers
    (`packages/cli/src/runtime/headless/cliPresentationHost.ts`,
    `packages/cli/src/chat/tui/state/subscribeApprovals.ts`) do not.
    Whether the terminal honours a choice made in a window is a product
    call.
64. **`texra init` writes the config file itself** (`writeInitConfig`,
    `packages/cli/src/runtime/platform/initConfig.ts`), replacing the whole
    file, where every other setting write goes through `Settings.set` and
    merges. The written object is part of the command's JSON result.
    Decision: whether `--force` replaces or merges.
65. **`texra run --input <dir>` lists LaTeX files with a raw glob**
    (`packages/texra/src/controllers/session/taskFiles.ts`): case-sensitive
    on POSIX, and it enters `build/` and `node_modules/`.
    `listWorkspaceFiles` is the owner. The call: which directory set it
    skips for an input, the launch form's or the bulk operations', which
    also skips `notes/` and `figures/`.

### The windowed hosts and the trace viewer

66. **The extension registers `Sessions.closeAll` twice**
    (`packages/extension/src/extension.ts`), and the second site's comment,
    "registered last", is false: more scoped work is registered after it.
    The second call closes sessions before the fibers forked earlier are
    interrupted, so check the order before deleting it.
67. **The desktop renderer guesses the platform** from `navigator.platform`
    (`packages/desktop/src/renderer/main.ts`) while the main process reads
    `process.platform` for the same accelerator glyphs. The preload can
    pass the main process's answer; that needs a new member on the preload
    bridge and a value for the design harness, which has no preload.
68. **The exported trace page's inline document is named on both ends.**
    `packages/texra/src/controllers/export/standaloneTraceHtml.ts` writes
    `window.__TEXRA_TRACE__` and
    `packages/trace-viewer/src/traceHostBridge.ts` declares and reads it; a
    rename on one side breaks every exported page with no compile error. A
    `declare global` cannot take a constant's name, so the fix is the
    writer emitting a typed element the viewer reads
    (`<script type="application/json" id=…>`) with the id shared. That
    changes the exported page.
69. **The trace viewer rebuilds the store's table of fact kinds.**
    `readTraceFacts`
    (`packages/harness/src/shared/schemas/traceDocument.ts`) hard-codes the
    goal plugin's kinds and takes the app's retired list as a parameter,
    and `packages/trace-viewer/src/traceDataSchema.ts` passes
    `THEORY_RETIRED_FACT_KINDS` by hand, where a store reads every plugin's
    `factKinds` and `retiredFactKinds`
    (`packages/texra/src/tools/registry.ts`). They agree while theory is
    the one plugin that retires a kind; a plugin's new live kind would read
    as unavailable in the viewer. The fix is one app-level list the
    registry exports. The viewer is a browser bundle, so check what
    importing the registry pulls in, or give the table a browser-safe form.
70. **Edits made outside TeXRA reach only the extension's launcher.** The
    snapshot source
    (`packages/texra/src/controllers/session/hostSnapshotSource.ts`) follows
    `workspaceFilesWritten` for TeXRA's own writes on every host, and takes
    a host's `filesChanged` stream for the rest. The extension binds its VS
    Code watcher
    (`packages/extension/src/progressView/ProgressViewProvider.ts`); the
    desktop binds `Stream.never`
    (`packages/desktop/src/main/desktopProjectBindings.ts`), so a file made
    by a terminal command is missing from its launcher until the project is
    reopened. An Effect `FileSystem.watch` of the whole project holds, on
    Linux, one inotify watch per directory, `.git` and dependency folders
    included. Decision: accept that cost, take a watcher backend with
    exclusions, or leave the desktop without one.
71. **A sign-in prompt that cannot be shown is handled by each windowed
    host.** The presenter port
    (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`)
    gives `presentDeviceCode` an empty error channel, so each host reports
    its own failure. The extension
    (`packages/extension/src/frontend/auth/subscriptionSignIn.ts`) logs it
    and shows a toast; the desktop (`reportPresentation`,
    `packages/desktop/src/main/desktopSettingsIpc.ts`) shows a dialog and
    logs nothing. Proposed: the presenters fail with an error, `signIn`
    races a device-code presenter's failure against the poll and ends the
    sign-in with `SubscriptionSignInFailed`, which the settings body
    already logs and shows on both hosts. Decision: a prompt that cannot be
    shown ends the sign-in instead of leaving the poll running. The empty
    channel was recorded as deliberate earlier, so this reverses it.
72. **A file the settings view opens lands in another kind of tab** than
    one the window opens, in the extension:
    `packages/extension/src/settingsView/SettingsViewProvider.ts` opens a
    pinned text editor, while `openFile`
    (`packages/extension/src/progressView/openFile.ts`) runs `vscode.open`.
    On the extension, "open a folder" reveals it in its parent; on the
    desktop it opens the folder. Which one is meant is a product call.
73. **A welcome-page sign-in while settings load** is rejected on the
    desktop (`packages/desktop/src/main/desktopHostRequests.ts`) and waited
    for in the extension (`packages/extension/src/extension.ts`).
74. **A fatal error is headlined three ways.** The extension
    (`packages/extension/src/frontend/system/unhandledRejectionSurface.ts`),
    the desktop (`packages/desktop/src/main/fatalStartupError.ts`) and the
    CLI (`formatCrashReportLine`,
    `packages/cli/src/runtime/platform/cliContext.ts`) share the detail,
    not the headline, and what each does next differs (rethrow to Node,
    quit the app). Only the CLI links the issue tracker. This is a copy
    decision.
75. **A desktop project's name has two owners.** The renderer stores a
    rename in its shell state
    (`packages/desktop/src/shared/desktopShellState.ts`) and overlays it on
    the display (`packages/desktop/src/renderer/main.ts`); the window
    title, notifications, dialogs and the new-task heading read the folder
    name from `projectDisplayOf`
    (`packages/texra/src/shared/session/hostSnapshot.ts`). A renamed
    project is "Thesis" in the rail and `paper-v2` everywhere else. The
    name belongs in main's project records, which moves where it is stored.
76. **Two rules guard the desktop's `shell.openExternal`.**
    `isAllowedExternalUrl`
    (`packages/desktop/src/main/desktopNavigationPolicy.ts`) allows a fixed
    set of hosts over https; the `OPEN_LINK` route
    (`packages/desktop/src/main/desktopWindow.ts`) allows any web address.
    A left click on an arXiv link opens it and a middle click is dropped.
    Which rule holds is a security call.
77. **Whether the desktop window is dark is decided three times.** The
    renderer (`packages/desktop/src/renderer/main.ts`) treats a light
    high-contrast theme as light; `themeIsDark`
    (`packages/texra/src/ui/wa/waColorScheme.ts`) and the Monaco theme
    (`packages/texra/src/ui/monaco/monacoLoader.ts`) treat high contrast as
    dark; main (`packages/desktop/src/main/desktopBrowserWindow.ts`) takes
    the renderer's answer and also computes its own. Not run under forced
    colors.
78. **Two sample-project paths in the extension**
    (`packages/extension/src/commands/system/sampleProjectCommands.ts`): an
    existing `texra-sample` folder is opened when no folder is open and
    rejected inside a workspace. Low value.
79. **No screenshot covers the plan usage card.**
    `packages/desktop/tests/e2e/screenshots.spec.ts` shoots the
    subscription section; the usage card itself (`subscription-usage-row`,
    on a coding plan's key row) is in no screenshot.

### LaTeX

80. **Preview cleanup looks beside the source and in `build/`**
    (`packages/texra/src/housekeeping/artifactFiles.ts`); the extension
    builds where LaTeX Workshop's `outDir` says
    (`packages/extension/src/frontend/latex/openBuild.ts`), so another
    `outDir` keeps every preview's files. The host that builds should hand
    its output directory to the cleanup.
81. **The `\criticize` confidence scale is worded twice for a model**
    (`packages/texra/src/tools/theory/programs/annotate.js`,
    `packages/texra/src/tools/DiagnosticsTool.ts`), and `annotate.js`
    carries its own brace scanner and `.tex`-only test.
82. **The LaTeX extensions have two homes.** `LATEX_EXTENSIONS`
    (`packages/texra/src/shared/latexFileTypes.ts`) counts `.ltx` and
    `.latex`; the launch form's lists
    (`packages/texra/src/common/files/fileHandlingRules.ts`) name only
    `.tex`. Which list the form offers is a product call.

### Logging, errors and small text rules

83. **A log entry's level is mapped to an Effect severity in three
    tables**: `ENTRY_LEVEL` (`packages/harness/src/logger/logSink.ts`), its
    inverse `ENTRY_LOG_LEVEL` in
    `packages/cli/src/runtime/platform/logSinks.ts`, and the row level in
    `packages/desktop/src/renderer/logsPane.ts`. They agree today; sharing
    means one more export on a public entry.
84. **llm's `toErrorMessage` is shallow** (`packages/llm/src/errors.ts`):
    an OAuth failure shows `fetch failed` without the cause the harness's
    version (`packages/harness/src/utils/errors/errorMessage.ts`) would
    show. llm sits below the harness and cannot import it, and the
    harness's version is browser-safe on the schemas entry, so the cause
    walk would move down into llm and llm's entry would have to stay
    browser-safe. The
    [storage errors note](2026-11-03-storage-errors-and-stop-paths.md)
    records the two helpers as kept apart.
85. **CRLF on a string is normalized inline** at about seven sites
    (`packages/harness/src/tools/approval/toolEditApproval.ts`,
    `packages/texra/src/controllers/approval/ToolEditApprovalController.ts`,
    `packages/harness/src/tools/gitignore.ts`,
    `packages/harness/src/common/parsing/frontmatterFence.ts`,
    `packages/harness/src/utils/files/fsDurability.ts`, …), beside the
    display rule that also takes a lone CR
    (`packages/texra/src/shared/utils/lineEndings.ts`). Each is one
    `replaceAll`; a shared export is not clearly worth it.
86. **Hashed ids outside `truncatedHexId`**: the service protocol's digest
    (`digest12`, `packages/texra/src/controllers/server/protocol.ts`) and
    the service paths' tag
    (`packages/texra/src/controllers/server/discovery.ts`) slice their own
    sha256. `truncatedHexId` is not on a public entry, and one more export
    for two app sites was not worth it on its own.
87. **`formatError`'s 500-character cap** has a few callers, while most
    sites write `${prefix}: ${toErrorMessage(e)}` by hand without a cap.
    The choice is to delete the cap or to apply it where a notice renders.

### Build, packaging and aliases

88. **Harness aliases share names with app directories**: `@model/*` and
    `@controllers/*` (`tsconfig.json`) sit beside
    `packages/texra/src/model` and `packages/texra/src/controllers`.
    Renaming the harness's `controllers/` to what it holds (the session
    store) is the step.
89. **Which SDK entries are browser-safe is written beside `exports`**: a
    denylist in `oxlint.config.mts`, an allowlist in
    `packages/harness/scripts/validate-artifacts.mjs` and the entry files
    of `CORE`. A new subpath is in none of them, and the llm root entry,
    which the webviews import, is browser-built nowhere.
90. **The extension's webview list is written at six sites**
    (`packages/extension/vite.config.mts`, three scripts of
    `packages/extension/package.json`, `scripts/verify-vsix-contents.mjs`,
    `scripts/extension-package-utils.mjs`,
    `scripts/verify-extension-package-invariants.mjs`). An entry added to
    the Vite config alone is never built.
91. **The SDK pair is packed by two routines**
    (`packages/harness/scripts/publish-npm.mjs`,
    `packages/harness/scripts/example-packed.mjs`), and the release job
    packs three times, so the tarball the example tests is not the one
    published. It is the publish path: it needs a dry run.

## Checked and left

- **The CLI's own project open**
  (`packages/cli/src/runtime/platform/initPlatform.ts`) beside
  `openProjectRoots`: its config stores are open before the runtime exists,
  and it needs both sessions lazily. What it restates is one conditional,
  which goes when a project stops having a service session and a local one.
- **llm's `no-api-key` route as `unserved`**
  (`packages/llm/src/models/modelRoute.ts`): no catalog model reaches it,
  but `isUnservedModel` would then disagree with the route, and the catalog
  test in `src/test-kernel/model/ComputeModelOptions.vitest.ts` reads the
  kind to catch exactly that entry.
- **`texra config show` and `/config` each read the settings rows**
  (`packages/cli/src/commands/config.ts`): four lines in each, with a
  different key spelling for each reader.
- **`pathToLocationIn`'s separator check**: it agrees with `escapesRoot` on
  every input, and has one caller.
- **Resuming a run with no saved configuration**: the app's rejection is
  `readRelaunchSetup`
  (`packages/texra/src/controllers/session/runActionPolicy.ts`); the
  harness's decision does not reject a run for a missing configuration
  alone, so the app's check is not a second copy of it.
- **The trust review's skill count**
  (`packages/harness/src/common/plugins/pluginManifest.ts`) counts
  `SKILL.md` files where the loader drops invalid ones: the loader is above
  the manifest's layer, so the count cannot ask it without moving the
  validity rule down.
- **The sign-in presenters' failed "copy link"**
  (`packages/desktop/src/main/desktopSignInPresenters.ts`): the desktop
  opens the browser first, so its different answer follows from the host.
- **The device-code sign-in text**: both windowed hosts read
  `SIGN_IN_PROMPT.deviceCodeSteps`; the terminal prints the complete URL
  because it has no button to carry it.
- **`turnText` in the history query**: the query reads a looser decoded row
  type than `TurnResult`, so calling the owner needs a wider parameter for
  one caller.
- **`toErrorMessage` in `packages/llm/src/node.ts`**: the hand-written line
  agrees with the owner, and the fact-spread count rejects one more file
  naming the predicate.
- **A user's own MCP server named `_db`**: `mcp___db__tool` splits at the
  right `__`, so `ServerNameSchema` keeps allowing a leading `_`; only a
  plugin's composed name was wrong, and that is fixed.
- **`texra run`'s "N agents" line**
  (`packages/cli/src/runtime/headless/runProgressRenderer.ts`) counts only
  live agent children, since it names the first one: a different fact from
  the rollup.
- **Lean's `lake` spawn**
  (`packages/texra/src/tools/lean/direct/leanServer.ts`): elan installs
  `lake.exe`, which Node finds without the shim lookup, so `argvCommand`
  stays internal to the harness.
- **`START_TIMEOUT` / `STOP_TIMEOUT`** in the MCP server and the background
  service client: same names, different processes and budgets.
- **`os.homedir()` in `defaultNodeStorageRoot`**
  (`packages/texra/src/platform/defaults/nodeStorage.ts`): the process has
  no global store without a home, so the throw is the right failure.
- **One builder for the line that says how to check on a background run**
  (`packages/harness/src/agent/runtime/delegation/AgentTool.ts`,
  `packages/harness/src/agent/runtime/delegation/TaskTool.ts`,
  `packages/harness/src/tools/bash.ts`,
  `packages/harness/src/tools/codemode/backgroundScript.ts`): the four
  sentences name different things to read; what they share is the path.
- **A parent-traversal test by segment in
  `packages/texra/src/utils/system/binaryResolver.ts`**: its callers pass
  tool names from the app's own tables.
- **A shared `import.meta.url` shim** for `scripts/code-sandbox-worker.mjs`
  and `packages/extension/esbuild.config.mjs`: the extension's banner
  carries two other statements, so the shared part is one line.
- **The Effect plugin on `packages/harness/tsconfig.example.json`**: it
  compiles under the settings a consumer of the packed package has.
- **A second owner for `launchNotice`**: only the extension has a view that
  can fail to reveal, so the toast stays there and reads the app's label.
- **The Pro mode chip** beside `modelSelectionLabel`: three `=== 'pro'`
  tests, each one line, and the chips show the effective effort where the
  label shows the named one.
- **`Sha256Schema` for the MCP revision key**
  (`packages/harness/src/common/plugins/mcpServers.ts`): the pattern is the
  same, but the schema is documented as a content address and the key is
  random bytes.
- **`listTasks` ordering by `launchedAt`**
  (`packages/texra/src/controllers/server/taskList.ts`): it merges several
  projects' runs, and a commit ordinal orders only within one session.
- **One stream for "model routing changed"** in the terminal and the host
  snapshot: one subscribes before it forks its followers and the other is a
  cold stream; the shared predicate is already `routedApiKeyProvider`.
- **The desktop log line's schema in the renderer**
  (`DesktopLogLineSchema`, `packages/desktop/src/renderer/logsPane.ts`): it
  decodes a file read back, where a line from another writer is expected;
  the writer's type is not a decoder. The desktop's console-level table
  (`packages/desktop/src/main/desktopAppLog.ts`) maps console methods, a
  different fact from the severity tables.
- **Ranking a startup resume's model as `history`**: tried and reverted.
  The resume runs the stored run on its recorded model, so the announced
  fallback never reached the invocation. The explicit rejection at startup
  is the honest answer.
- **`texra models list --all` lists unserved models**: it is an access
  listing that says why each model cannot run, not the list a person
  enables from.
- **A relative plugin source**: `texra plugin install` and `/plugins add`
  agree, since the CLI's workspace root is its working directory; the
  settings page's home-directory fallback is a GUI fact.
- **`sameIdentity` in the harness and in llm**: only the name is shared;
  one compares an offered tool, the other a provider part.
- **`formatConversation` in the CLI and in the harness**: the node
  rendering is already shared (`formatConversationMessage`); each caller
  composes its own output.
- **`cloneOverleafProject` in the extension and the app**: the command
  prompts and presents over the app's one clone program.
- **One CLI presentation map** for
  `packages/cli/src/runtime/headless/cliPresentationHost.ts` and the TUI's
  `presentInTranscript`: every sentence already comes from one function,
  and what differs is the sink, so a shared map would only forward.
- **The MCP server's secret filter**
  (`packages/harness/src/tools/mcp/mcpServer.ts`) passes a project `.env`
  approval policy that `inheritedEnv` withholds from every other child. It
  matters only when the server is itself a harness process; the three
  child environments otherwise stay as
  `.agents/docs/refuted-candidates.json` records them.
