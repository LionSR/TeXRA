# Logic in the wrong layer: open items

Date: 2026-12-15
Status: proposed
Origin: the scheduled audit for abstraction-layer violations (a rule a host
implements beside its owner, a fact a renderer derives, provider or product
knowledge in the wrong one of llm, the harness and the app). It wrote one
note a day from 2026-11-19 to 2026-12-15; this note replaces those daily
notes, whose text is in git history. Every item below was read against the
tree at `825b3ab`, and what had landed or lost its code since was dropped.
The run of 2026-12-17 moved three items into llm (the Codex CLI's quota
protocol, the Responses deadline a history edit keeps, audio in a tool
result) and added the items marked 2026-12-17, read against `d6e82d9`.

## Open

### No decision needed

1. **OpenAI's temperature rule sits in llm's generic prelude.** `sampled`
   (`packages/llm/src/api/configuration.ts`) is the one provider branch
   there; every other provider's temperature rule is a row of
   `RESPONSES_ROUTES` (`packages/llm/src/api/responsesConfiguration.ts`).
   Moving it changes what a request carries on each OpenAI route, so it
   needs a live run with a key. Take it with the MiniMax temperature finding
   of the responsibility audit.
2. **The image limits of two protocols are not established.** `IMAGE_LIMITS`
   (`packages/llm/src/protocol.ts`) has a row per protocol. Only the
   Anthropic row is sourced (8000 px, and 2000 px in a many-image request).
   The OpenAI Responses and Google Interactions rows carry the same numbers
   over and say so in the table. Replace them with each provider's
   documented limits, from a source the repo can cite; GPT and Gemini
   behaviour then changes there and nowhere else.
3. **The extension names the secrets folder by hand.**
   `packages/extension/src/commands/api/apiKeyCommands.ts` writes
   `~/.texra/secrets` beside `secretsDirectory`
   (`packages/harness/src/platform/defaults/fileSecrets.ts`), and the
   terminal says where a key is stored in other words. Same path today.
4. **`annotate` carries its own copy of the brace-balanced macro scan.**
   `withoutAnnotations`
   (`packages/texra/src/tools/theory/programs/annotate.js`) repeats
   `packages/texra/src/latex/braceBalancedMacro.ts`, and the two differ on an
   unclosed third group. A program's module imports nothing of the app, so
   the copy stays until programs can take helpers.
5. **The resources tool multiplies the cache-read price itself.** `pricesOf`
   (`packages/harness/src/tools/ResourcesTool.ts`) does what llm's turn
   pricing does. Worth changing only if llm exports its listed rates.
6. **The trace viewer names the page by the run's identity and the tab by
   its title.** `traceDisplayName` (`packages/trace-viewer/src/traceFrames.ts`)
   reads `runIdentityName`; the run tab paints `run.title`, which a
   `run.description` row replaces
   (`packages/harness/src/shared/session/sessionViewUpdate.ts`). The page
   title and the shell header differ from the tab for a described run. The
   title rule needs the run's record, so the fix is the page reading the
   mounted shell's session view, not a second reading of the rows.
7. **The ChatGPT plan's name is decoded in UI copy.** `CHATGPT_PLAN_NAMES`
   (`packages/texra/src/ui/copy/modelAccess.ts`) reads the
   `chatgpt_plan_type` claim that llm takes from the token
   (`packages/llm/src/oauth/chatgpt/chatgptProvider.ts`). The vocabulary
   belongs beside the claim. Left because the plan name also feeds the
   settings view's badge wording, which has its own look.
8. **A child's delivery is worded when the run consumes it.** `logFollowUps`
   (`packages/harness/src/agent/runtime/FollowUps.ts`) stores
   `followUpDisplay` text (a preview cap, glyphs, "open the subagent
   transcript") in the user row, where the queued view renders the same
   function live. Carrying the typed delivery in the row and wording it in
   the projection is a payload change, so it needs a row-version step.
9. **Plugin trust review is prose built in the harness.** `reviewLines`
   (`packages/harness/src/common/plugins/pluginTrust.ts`) is read by the
   model, the settings view and the terminal. No surface gets the facts
   (servers, programs, hooks, native entry) as data.
10. **The turn layout classifies two tools by name.**
    `packages/texra/src/ui/progress/turnLayout.ts` tests `grep` and `glob`
    beside the row model that owns what a tool name selects
    (`packages/harness/src/shared/tools/toolKind.ts`). A `category` on the
    row model would take the names out of the view; it is a new field on a
    shared shape for one reader.
11. **`StageList.ts` tests `position === 'running'` beside its own
    `isWorking` read** (`packages/texra/src/ui/progress/components/StageList.ts`).
    The two differ for an interrupted run.
12. **The settings controller words its notices inline.**
    `packages/texra/src/controllers/settingsView/settingsToolCommands.ts`
    writes its LaTeX, editor and extension messages as literals where its
    sibling commands read `ui/copy`.
13. **Which delivery family a run kind uses is decided in three files**:
    the `FAMILY_OF` table in
    `packages/harness/src/agent/runtime/leftoverChildren.ts`, and the
    writers that name a `DELIVERY_FAMILY` member themselves in
    `packages/harness/src/tools/bashDelivery.ts` and
    `packages/harness/src/agent/runtime/scriptRun.ts`.
14. **Two llm predicates have only app readers.** `isCodexModel` and
    `isClaudeCodeModel` (`packages/llm/src/models/modelRoute.ts`) are read
    outside llm only by the app's agent-CLI tools
    (`packages/texra/src/tools/agentCli/codexConfig.ts`,
    `packages/texra/src/tools/agentCli/claudeAgent.ts`). They state which
    models another vendor's CLI runs, which is the app's question;
    `codexBackendModelId` stays, since llm's own Responses configuration
    reads it.
15. **A pasted image is named at render time.**
    `packages/texra/src/shared/utils/pastedImageName.ts` reads `Date.now()`,
    so the host checks the name again. The composer writes the `[name]` chip
    into the draft as the paste lands, before the host answers; naming on
    the host makes the chip wait for that answer, which is a change to the
    composer and not a move.
16. **A desktop "shared" module only the renderer reads.**
    `packages/desktop/src/shared/desktopShellState.ts` belongs under
    `packages/desktop/src/renderer/`.
    Checked 2026-12-18, wrong: the main process reads it too, through
    `packages/desktop/src/shared/desktopCommandSurface.ts`
    (`WORKBENCH_KIND_META`), which `desktopShellIpc.ts` and
    `desktopMenuTemplate.ts` import, so it is shared.
17. **`GlobalStorageFs` has no reader.** The process builds it
    (`globalStorageFsLayer`, `packages/harness/src/platform/rootedFs.ts`)
    and the platform services list it, but no program in any package reads
    it; every reader of global storage takes the path as data. Removing it
    from the `./plugins` entry changes the published surface, which is the
    owner's call.
18. **Two image measures.** `isOversizedImage`
    (`packages/harness/src/tools/attachments.ts`) and `getImageDimensions`
    (`packages/harness/src/utils/files/mediaConversion.ts`) both call
    `image-size`; one treats unreadable bytes as not oversized, the other
    fails. A shared reader would need both policies, so it saves nothing
    until one of them changes.
19. **"Redact with this machine's home" is written twice**
    (`packages/cli/src/runtime/doctor.ts`,
    `packages/desktop/src/main/desktopAppLog.ts`), with the same result. Two
    callers.
20. **The walkthrough in `packages/extension/package.json` says "Clone from
    Overleaf" and "Download from arXiv"** where the app's copy says "Import
    Overleaf" and "Import arXiv" (`packages/texra/src/ui/copy/onboarding.ts`).

21. **The persistent deadline's expiry is one event with two error kinds
    (2026-12-17).** The harness raises `invalid-request` when the deadline
    it keeps passes (`packages/harness/src/agent/runtime/ModelInvoker.ts`);
    the codec raises `provider-rejection` for the provider's
    (`packages/llm/src/api/openaiResponsesCodec.ts`), with the same
    sentence. Neither retries. One llm builder for both needs one kind
    chosen, and `packages/harness/test/agent/runtime/RetryState.vitest.ts`
    pins the text.
22. **`firstPartyResponses` tests the provider inside a per-provider table
    (2026-12-17).** The `openai`, `xai` and `meta` rows of
    `RESPONSES_ROUTES` (`packages/llm/src/api/responsesConfiguration.ts`)
    share one function that asks `config.provider` four times. A fields
    record per row, as `vendorRoute` takes, was sketched and left: three of
    its five columns are one fact (OpenAI's own endpoint), so the record
    restates the branch as data.
23. **The external agents' model lists are chosen by name (2026-12-17).**
    `agentModelOptions`
    (`packages/texra/src/tools/agentCli/externalAgents.ts`) branches on
    `'antigravity'` and `'codex'`, and every other name takes the Claude
    Code branch. Each agent's module owns its default model already; a
    `listModels` beside it would make `EXTERNAL_AGENT_MODELS` and the
    branches one table of rows.
24. **Each painter words the row model's "no output" marker (2026-12-17)**:
    `packages/cli/src/chat/tui/panes/toolRenderers.tsx` and
    `packages/texra/src/ui/progress/formatters/logFormatters/toolFormatters/toolSections.ts`
    both write `(no output)` where `showsNoOutputMarker`
    (`packages/harness/src/shared/transcript/toolRowModel.ts`) decides it.
    Same text today.
25. **The run tab reads a model's provider off its string (2026-12-17).**
    `packages/texra/src/ui/progress/components/RunTab.ts` falls back to
    `run.model.split('/')[0]` for a reference the catalog lacks, such as
    `google/antigravity`. One reader.

### A decision first: models, plans and sign-in

26. **Only the model list checks the ChatGPT account's catalog.**
    `computeModelOptions` (`packages/harness/src/model/computeModelOptions.ts`)
    names `'chatgpt-subscription'` and marks a model the signed-in account
    does not list as unserved. `decideRoute`
    (`packages/harness/src/agent/runtime/modelAccess/routeDecision.ts`),
    which a resume and an in-run model switch bind through, never reads the
    catalog, so after an account switch a run can bind a ChatGPT route its
    backend rejects. Every other per-plan rule is a `PLAN_DECISIONS` case
    (`packages/llm/src/models/modelRoute.ts`). The fix is the account's
    served Codex ids in the route facts and the test in that case, which
    deletes the override in the model list. Decision: should an unlisted
    model fall back to the API key, as llm's order would, or stay unserved,
    as the list says today? The same decision answers whether other session
    plans list their served models.
27. **Which setting switches each plan on has three owners.**
    `PREFER_SUBSCRIPTION_SETTINGS`
    (`packages/harness/src/shared/state/stateSettings.ts`) covers the
    session plans, `readModelSettings`
    (`packages/harness/src/model/modelSettings.ts`) reads the two
    coding-plan switches by name, and
    `packages/texra/src/shared/model/codingPlans.ts` names them again with a
    hand-written `exclusiveCredential` column that follows from the llm
    manifest's `kind`. One harness table keyed by plan route would own it.
    Decision: the session switches live in `config` and the coding-plan
    ones in `globalState`.
28. **The transcription key is read through a deprecated chat model.**
    `packages/texra/src/controllers/session/hostDraftRequests.ts` asks for
    `ownKeyCredential` with `MODEL_CONFIGS['openai/gpt-4o-2024-11-20']`, a
    model it never calls; `transcribeAudio`
    (`packages/llm/src/api/openaiTranscription.ts`) owns the client and the
    transcription model id. llm-zoo marks that chat id deprecated, and it is
    missing from `PINNED` (`packages/texra/test/model/PinnedModels.vitest.ts`),
    so the bump that retires it fails nothing. Adding it to `PINNED` does not
    work: the pinned-model suite rejects a deprecated id. Decision: what the
    harness exposes as the credential for transcription (a route of its own,
    or the OpenAI own-key route by provider). It is also an open question of
    the subscriptions-as-credentials feature proposal.
29. **The device-code sign-in copies the link in the terminal and the code
    in the windows.** `deviceCodeDetail`
    (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`)
    puts the one-time code on the clipboard; the terminal's copy key takes
    the verification link, which `CliSignInProgress` carries as an explicit
    value. Decision: which one.
30. **The probe and the run search for a command in different orders.**
    `findCommand` (`packages/texra/src/utils/system/binaryResolver.ts`) reads
    the app's directories first; the child's `PATH` has them last
    (`extendEnvPath`, `packages/harness/src/utils/system/platformPaths.ts`).
    With two installs the doctor can name a binary other than the one that
    runs. Decision: which order wins.
31. **The image processor's version command is written twice.**
    `IMAGE_TOOL_COMMANDS`
    (`packages/harness/src/utils/files/mediaConversion.ts`) and the `gm`
    row's version arguments in
    `packages/texra/src/shared/constants/latexToolchain.ts` both say
    GraphicsMagick has no `--version`. The harness cannot read the app's
    table; the app could read the harness's, but its row also carries
    install hints, so the table would still name the tool. Decision: should
    the app's dependency banner ask the harness which processor it found?
32. **Tool-use turns go out as background work.** The bind option
    `background` (`request.textOnly`,
    `packages/harness/src/agent/runtime/modelAccess/binding.ts`) is read in
    one place in llm, `servesWebSocket`
    (`packages/llm/src/api/configuration.ts`): it only gives up the
    persistent WebSocket. Whether a turn goes out as background work is
    `backgroundCapable(configuration)` (`packages/llm/src/turn.ts`): a
    GPT-family Responses route, or Google with server-side state on. So
    every turn on those routes goes out as background work, a tool-use turn
    included. Decision: should a tool-use turn stream in the foreground
    instead? If so, a protocol model carries `background` only when the bind
    asked for it and the route can carry it. It changes what is sent to
    OpenAI and Google, so it needs a live run with a key.

### A decision first: what a run shows on each surface

33. **The spend a run shows is the run's tree in the windows and the whole
    task in the terminal.** The usage panel
    (`packages/texra/src/ui/progress/components/UsagePanel.ts`) shows
    the selected run's `treeUsage` and its own calls; `taskCostStatus`
    (`packages/cli/src/chat/tui/sessionStatus.ts`) shows the root's. With a
    child selected the two figures and the "own model calls" share differ.
    Decision: run spend or task spend. Then one reading beside `agentsSpent`
    (`packages/texra/src/ui/copy/tokenUsage.ts`) for both.
34. **Whether a run shows its model is decided per surface.** The web run
    tab shows it for an agent run only
    (`packages/texra/src/ui/progress/components/RunTab.ts`); the terminal's
    run list for any child
    (`packages/cli/src/chat/tui/panes/SubagentList.tsx`), and its child
    header and Copy diagnostics whenever the view holds one. The view clears
    the model for a process run only
    (`packages/harness/src/shared/session/sessionViewUpdate.ts`), so a
    background script, which carries its parent's model, shows one in the
    terminal and none on the web. Clearing it in the view for a script run
    would also clear what the web composer selects for a shown program run
    (`packages/texra/src/ui/progress/components/SessionComposer.ts` reads
    `run.model`), and a program's model is the one its `agent` children
    start on. Decision: does a program run have a model to show and switch?
35. **A run row's status with a waiting descendant differs per surface.**
    The web tab (`packages/texra/src/ui/progress/components/RunTab.ts`)
    puts "waiting on you" above every status when `run.approval` is not
    `none`, a descendant's request included.
    `runStatusKey` (`packages/harness/src/shared/session/sessionView.ts`)
    puts `interrupted`
    above an own request and ignores a descendant's, and the terminal's list
    reads that plus the requests on the run itself. An interrupted parent
    with a waiting child reads differently per surface. Decision: does a tab
    show "waiting" for a descendant's request?
36. **Each renderer counts a run's children its own way.** `rollupOf`
    (`packages/harness/src/shared/session/sessionViewUpdate.ts`) counts
    every descendant, a script's calls included. The web's background-task
    card
    (`packages/texra/src/ui/progress/components/BackgroundTasksPanel.ts`)
    rebuilds the tree over `dispatchedChildren`
    (`packages/harness/src/shared/transcript/scriptStage.ts`), which leaves
    a script's calls to its stage, and computes its own rollup, earliest
    start and approval. The terminal's status bar, child list and `/status`
    read the view's rollup and child ids, so a script's calls show there as
    agents. The owner is the session view: a dispatched-children rollup on
    the run view. Decision: should the terminal stop counting a script's
    calls, which changes what its status bar says?
37. **Which children a run lists.** The web tree drops `process` children
    (`listedChild`, `packages/texra/src/ui/progress/components/RunTabs.ts`);
    the terminal's list keeps them
    (`packages/cli/src/chat/tui/state/cliState.ts`). The terminal has no
    background panel, so this may be intended. Decision: say so, or give the
    view one listing.
38. **"A live run" has three readings outside the view.**
    `packages/cli/src/runtime/headless/runProgressRenderer.ts` lists a child
    for the status line when `isLive`;
    `packages/cli/src/runtime/headless/sessionProgressSubscription.ts`
    writes the `run.children` record for `holder === 'here'`, under a
    comment that says live; `projectRuns`
    (`packages/harness/src/controllers/session/projectRuns.ts`) sets `live` from
    `holder === 'here'` too. A child idle between turns is in the record and
    off the line. The record is read by machines, so which reading it
    carries is a wire decision.
39. **The extension pill's spend counts a tree for `holder === 'here'`**
    (`packages/extension/src/frontend/statusBar/taskStatusBar.ts`) beside a
    count that reads the rollup's running runs. Decision: does an idle
    conversation's spend belong in the tooltip while another run works?
    Then a "roots whose tree is live" read beside `descendantRuns`.
40. **The terminal title derives session activity itself.**
    `packages/cli/src/chat/tui/terminalTitle.ts` computes approval over
    `attentionRequests` (this terminal's runs, plugin requests dropped) and
    running over `rootRunIds` plus a launch in flight, where the desktop
    title and the extension's pill call `sessionActivity`
    (`packages/harness/src/shared/session/sessionView.ts`), which reads the
    whole view. A detached child working in the background leaves the
    terminal title idle. Using `sessionActivity` needs that function to take
    a run scope and a pending-launch fact, or the terminal to bind a
    narrowed view; and a plugin request the terminal cannot show would turn
    its title to approval. Decision: the scope, and whether a working
    background agent under a waiting root reads as running in the tab.
41. **Why an ended run takes no message is said on the web only.**
    `renderEndedLine`
    (`packages/texra/src/ui/progress/components/RunConversation.ts`) words it
    in the composer's place; the terminal hides the input and says nothing.
    Decision: whether the terminal says it, from the same copy.

### A decision first: tool cards and approvals

42. **The tool-row sections that repeat the header are decided per host,
    differently.** The web (`renderToolSections`,
    `packages/texra/src/ui/progress/formatters/logFormatters/toolFormatters/toolSections.ts`)
    drops a file section naming the header's path and an identifier the
    header quotes. The terminal (`isHeaderRedundantSection`,
    `packages/cli/src/chat/tui/panes/toolRenderers.tsx`) drops any file
    section without a line range and the unlabeled yaml and shell dumps. One
    row shows different sections per surface. The row model already decides
    output (`rowOutput`,
    `packages/harness/src/shared/transcript/toolRowModel.ts`); a
    `restatesHeader` mark per section would hold the rule there. Decision:
    which rule a row keeps, since the two surfaces head a row with different
    text and merging the rule sets changes what each shows.
43. **A failed edit's diff.** The terminal paints none
    (`patchGroupsFromSections`,
    `packages/cli/src/chat/tui/panes/toolRenderers.tsx`); the web card paints
    it above the error and opens the card. The row model can drop the diff
    sections of a failed edit once one behavior is chosen.
44. **The approval card and its controller both decide "is this a LaTeX
    file".** `packages/texra/src/ui/progress/components/ToolEditRequestPanel.ts`
    offers `previewProposed` only for a LaTeX file, and
    `packages/texra/src/controllers/approval/ToolEditApprovalController.ts`
    branches on `isLatexFile` again, falling back to `openProposed`. No host
    sends the action for another file, so that branch and both hosts'
    `openProposed` are unreachable from a card; desktop approval tests drive
    it directly to edit the proposed copy on disk. Decision: delete the port
    and rewrite those tests through the diff view, or give every file an
    "open proposed copy" action.
45. **Switching an installed plugin is decided per host.** The settings card
    switches any enabled plugin off
    (`packages/texra/src/ui/settings/components/plugins/PluginCard.ts`). The
    terminal's `/plugins` only disables a plugin that is enabled and trusted
    (`packages/cli/src/chat/tui/forms/PluginsListForm.tsx`); otherwise it
    opens the trust review, so a plugin that changed after it was trusted
    cannot be switched off there (the explicit disable command still can). A
    `pluginRowToggle(row)` beside `pluginRowSwitchable`
    (`packages/texra/src/ui/copy/plugins.ts`) that both hosts dispatch on is
    the fix. Decision: should Enter in the terminal disable, as the web
    switch does, and may either host switch off an enabled plugin that no
    longer reads?
46. **The terminal turns a chat approval policy into run grants.**
    `setApprovalPolicy` (`packages/cli/src/chat/tui/runChatTui.tsx`): `yolo`
    grants a bypass on the root, leaving it revokes one, anything else sets
    a limit. The GUI hosts change the project's policy instead. Decision:
    whether a per-chat policy is a harness request. Two scopes stay explicit
    in it: on a failed run-policy write the chat already holds its new
    launch preference, and restoring the old one would also affect future
    launches; and the change needs a retry contract that preserves a later,
    independently granted run permission.

### A decision first: hosts and setup

47. **What a blank or padded settings field means is decided per tab and per
    host.** The Git tab trims and resets on blank; the Agents tab turns a
    blank number into zero (`onEmpty: 'zero'`,
    `packages/texra/src/ui/settings/tabs/AgentsTab.ts`); `/config`
    (`packages/cli/src/chat/tui/forms/CliConfigForm.tsx`) stores a string
    untrimmed, resets a blank string and rejects a blank number. One
    host-neutral reading beside `settingEnumChoices`
    (`packages/texra/src/shared/settingsView/settingRows.ts`) would answer a
    value, a reset or an error for a row and its raw text. Decision: does a
    cleared number mean zero or the default?
48. **The extension keeps its own first-run flag** (`WELCOME_SHOWN_KEY`,
    `packages/extension/src/extension.ts`) beside the app's onboarding
    funnel (`packages/texra/src/controllers/onboarding/onboardingFunnel.ts`),
    whose flags are user-scoped. A person who finished onboarding in the
    desktop or the terminal still gets the launcher revealed once in VS
    Code. Decision: should the reveal read the funnel's state?
49. **`texra setup` builds its own setup launch.** The terminal swaps in
    `entryAgent(SETUP_AGENT_NAME)` and waits for a message
    (`packages/cli/src/chat/tui/runChatTui.tsx`). The GUI's `runSetup`
    (`packages/texra/src/controllers/session/openGuiWindow.ts`) starts the
    run on a first instruction with `resolveSetupLaunchModel` and selects a
    setup run that is already held instead of starting a second. Decision: should the terminal setup start on its
    own, as the windows do? If so, a host-neutral launch config comes out of `runSetup` for both.
50. **Showing a file is decided in two hosts.** `prepareFileForDisplay`
    (`packages/extension/src/frontend/latex/openBuild.ts`) and
    `buildDisplayProgram` (`packages/desktop/src/main/desktopPreviewHost.ts`)
    both check the file exists, word "File not found", open anything that is
    not TeX and build the rest. They differ on a missing file (a notice
    against a failure) and on where a workspace file builds. One function
    beside `compileForDisplay`
    (`packages/texra/src/controllers/approval/latexPreview.ts`) with the
    host's open, build and show as ports. Decision: does a missing file
    fail?
51. **The compile fixer's instruction and launch config are in the
    extension** (`packages/extension/src/commands/latex/latexCommands.ts`):
    `COMPILE_FIX_RULES`, `entryAgent()`, the default model and
    `helperModel: true`, none of it VS Code's. Decision: whether the rules
    survive the removal of prompt tutoring at all; if they do, they belong
    beside `packages/texra/src/agent/entryAgent.ts`.
52. **Two launcher requests have no desktop binding.** `useCurrentFile` and
    `addOpenedFiles` are the shared window body's
    (`packages/texra/src/controllers/session/openGuiWindow.ts`), over an
    optional `editor` binding with `currentFile` and `openedFiles`. The
    extension binds it; the desktop binds none and rejects both. Decision:
    does the desktop offer these buttons?

### A decision first: coding agents and bound requests (2026-12-17)

53. **A coding agent's launch is built in the terminal and in the windows,
    and the windows drop its attachments.** `texra run --agent`
    (`packages/cli/src/commands/run.ts`) writes the media paths into the
    instruction. `prepareSurfaceLaunch`
    (`packages/texra/src/controllers/session/surfaceLaunch.ts`) builds the
    same `{ label, system: '', tools: [] }` config and puts the files in
    `mediaFiles`, which a fresh external run never reads
    (`packages/harness/src/agent/runtime/processRun.ts` sends
    `config.instruction` alone); the composer still offers Attach. A
    follow-up with attachments is told they are not passed. The two also
    word an unknown agent differently. One launch function beside
    `EXTERNAL_AGENT_MODELS`
    (`packages/texra/src/tools/agentCli/externalAgents.ts`) for both.
    Decision: paths in the instruction, the "not passed" note, or no Attach
    for an agent launch.
54. **A request's target is bound by hand beside `commandFromView`.** The
    owner (`packages/texra/src/shared/session/surface.ts`) binds a stop or
    a delete to the run the person saw. The terminal's root stop and
    follow-up (`packages/cli/src/chat/chatSessionController.ts`) and the
    web follow-up (`packages/texra/src/ui/progress/sessionSurfaces.ts`)
    build `target: { historyId, createdAt }` themselves. A child stop on a
    run that is gone shows a rejection; a root stop and the web follow-up
    return silently. Decision: does a root stop the view cannot bind say
    so?
55. **Coordinator counts a run active by the web list's grouping.**
    `activeRun` (`packages/texra/src/tools/CoordinateTool.ts`) reads
    `runSection` from `packages/texra/src/ui/copy/runStatus.ts`, so a held
    child idle between turns is an active subtask, which `isLive`
    (`packages/harness/src/shared/session/sessionView.ts`) does not count.
    Its status and kind now read the harness's model vocabulary. Decision:
    does "active subtasks" include a held, idle child?
56. **A saved project name has no writer.** The responsibility audit's
    project-name item
    (`.agents/docs/proposed/simplification/2026-12-15-responsibility-audit-left-open.md`)
    predates the removal of the rename control. The name now lives on the
    surface record (`projectName`,
    `packages/texra/src/shared/session/surface.ts`), is read only by the
    desktop renderer (`packages/desktop/src/renderer/main.ts`), and cannot
    be changed or cleared. The window title, notifications and dialogs show
    the folder name. Decision: retire saved names, or apply them on every
    surface.

## Checked and left

- **The terminal's fallback notice**: the harness words one
  (`packages/harness/src/model/runModelDecision.ts`) and the terminal builds
  a longer sentence from `chooseLaunchModel`'s rows
  (`packages/cli/src/runtime/models/modelAccess.ts`). Only the terminal has
  a notice to word, and its sentence adds its own status words and
  recovery.
- **`texra init`'s `.gitignore` check** (`packages/cli/src/commands/init.ts`)
  matches exact lines where the harness has a full matcher that is not
  exported; the cost is one redundant line.
- **The picker's "expensive" badge reads the published price**
  (`packages/texra/src/shared/model/modelPicker.ts`), while the row's cost
  is the route's, $0 on a plan. The tooltip describes the model as
  published, and the fast-first order uses price as a stand-in for speed.
- **The trace viewer's existence check** (`traceFrame`,
  `packages/trace-viewer/src/traceFrames.ts`) leaves out the subscriptions
  that `readReplay`
  (`packages/harness/src/controllers/session/sessionViewLayer.ts`) checks:
  same result while the shell subscribes only to the trace's own run.
- **The GitHub Action template's key names**
  (`packages/cli/src/commands/installGithubAction.ts`): the action's inputs
  are defined in its own repository.
- **`blobAddress`** (`packages/harness/src/utils/core/idHash.ts`) is store
  vocabulary in `utils/` with four readers; moving it changes imports only.
- **One writer for a model selection string**
  (`packages/cli/src/chat/tui/forms/EffortListForm.tsx`,
  `packages/texra/src/shared/model/modelPicker.ts`): llm-zoo's formatter
  takes a model reference and the picker's rows carry a plain string, so
  each site would need a cast or a second lookup. Tried and reverted.
- **`texra tasks attach` reads the chat's layout**
  (`packages/cli/src/runtime/headless/taskAttach.ts` imports from
  `chat/tui/panes/`): printing the chat's rows is the point of the command.
- **`HistoryQuery` joins a response's text itself**
  (`packages/harness/src/agent/runtime/historyQuery/HistoryQuery.ts`): it
  reads the stored turn, whose type is wider than the turn result the shared
  text read takes.
- **The login-shell environment read picks the passwd entry's shell**
  (`packages/texra/src/platform/defaults/loginShellEnvironment.ts`), not
  `SHELL` first: the service and a Dock-started window must read the same
  environment however each was started.
- **Which run events are news per host** (`attentionOf`'s `finished`,
  filtered by the desktop and the terminal, unread by the extension): a
  product decision per host.
- **The terminal continues only a held or cancelled root**
  (`packages/cli/src/chat/chatSessionController.ts`), where the GUI sends a
  follow-up wherever the run accepts one: the terminal's comment says it is
  intended.
- **A quota window past its reset** is dropped by the web meters
  (`packages/texra/src/ui/progress/components/PlanUsageMeters.ts`), which
  tick, and not by the terminal's status bar, which reads the snapshot again
  on a timer and holds no clock. Each surface's own.
- **`sweepStaleFiles`** (`packages/texra/src/utils/files/pastedImageUtils.ts`)
  has only app readers; it stays in the app.
- **`formatCliSkillList`** (`packages/cli/src/commands/skills.ts`) prints
  the raw source scope on purpose: it is a tab-separated machine listing.
- **`packages/texra/src/housekeeping/artifactFiles.ts`** lowers file-name
  case on Windows and macOS itself; it is the only reader of that rule.
- **`packages/harness/src/agent/runtime/childRunBudget.ts`** reads the
  machine's parallelism at the one place the budget is sized.
- **The desktop terminal's environment**
  (`packages/desktop/src/main/desktopPtyHost.ts`) keeps the user's provider
  keys: it is the person's own shell.
- **A plugin hook's PATH fallback** (`/usr/bin:/bin` where PATH is unset,
  `packages/harness/src/common/plugins/pluginHooks.ts`) is the hook's
  minimal environment by design; the pin check rejects that case.
- **`RunEnd.usage` required**
  (`packages/harness/src/shared/schemas/runRecords.ts`): with the sum taken
  from rows it could always be present, but a process run would then report
  zero tokens where it reports none.
- **`copyToClipboard`** (`packages/cli/src/chat/tui/commands/slashForms.tsx`,
  a `node:child_process` spawn) and **`shortenCwd`**
  (`packages/cli/src/chat/tui/panes/StaticConversationTranscript.tsx`, a
  home-directory read on a render path): each has one caller, so a move
  alone deletes nothing.
- **The web settings page will not switch on a model that cannot run yet**
  (`packages/texra/src/ui/settings/components/profile/ModelSelectionList.ts`)
  while the terminal lets a person switch it on: a product rule per host.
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
  (`packages/texra/src/ui/settings/SettingsApp.ts`); the host test stays
  either way.
- **The LaTeX tab's `pathLines`**
  (`packages/texra/src/ui/settings/tabs/LaTeXTab.ts`) is not a copy of the
  toolchain's `needs`: that is one group (any supported compiler), and the
  tab shows one line per tool. Its `installAdvice` call is a pure read of
  one table, beside the controller's allowlist of install commands.
- **`renderKeyStatusIcon`** (`packages/texra/src/ui/wa/statusIcons.ts`)
  names the provider-key status in the kit, for two settings components.
  Moving it needs a new module for ten lines.
- **`logContextManagementEvent`**
  (`packages/harness/src/agent/trace/traceLogs.ts`) forwards for one caller,
  as every helper of that module does by design.
- **`packages/texra/src/controllers/session/taskFiles.ts`** is read only by
  the terminal; moving it needs `glob` in the CLI's dependencies.
- **`packages/texra/src/tools/editorHost.ts`** is the plugins' declared
  port; in `hosts/` it would make that directory import `tools/`.
- **The working-directory menu's `root:` prefix**
  (`packages/texra/src/ui/progress/components/composerChipMenus.ts`) also
  guards against the empty value a non-item selection reports.
- **The desktop rail's seen-set**
  (`packages/desktop/src/renderer/projectRail.ts`) tracks requests that are
  off screen, which the view's attention read does not know.
- **The two leftover-run sweeps**
  (`packages/harness/src/controllers/session/sweepLeftoverRuns.ts`,
  `packages/harness/src/agent/runtime/leftoverChildren.ts`) do different
  jobs at different times: one deletes ended shells at session open, the
  other finishes a resuming parent's children.
- **`rootWaiting` and `canStopRootRun`**
  (`packages/cli/src/chat/tui/state/sessionRunState.ts`) match none of the
  view's live, working or idle reads: Ctrl-C's rule counts a `ready` root
  and not one waiting on its own request.
- **`CHILD_TOOLS` and `DELEGATION_TOOLS`**
  (`packages/harness/src/shared/transcript/scriptStage.ts`,
  `packages/harness/src/shared/transcript/toolRowSections.ts`) differ by
  `self` on purpose: a script's `self()` call is a stage row, never a card
  with a launch section.
- **The file dialog's titles**
  (`packages/texra/src/controllers/session/launcherFilePicker.ts`) are not
  the launcher's button labels; reading them from the copy table needs a
  lookup that can miss.
- **The run-state updaters under `shared/session/`**
  (`packages/harness/src/shared/session/turnRowHandlers.ts` and its
  siblings) are read only by `agent/`, `tools/` and `controllers/`, but
  `packages/harness/AGENTS.md` places the row model there on purpose.
- **`texra`-prefixed hash domains in llm**
  (`texra-google-interactions-prefix-v1`,
  `texra-openai-responses-prefix-v1`): persisted names; renaming them is a
  format change.
- **`texra history delete` words its own "is active" line**
  (`packages/cli/src/commands/history.ts`): the shared sentence names the
  run's label, which would come from a session view a window of the service
  may not hold for that run.
- **Each GUI host stages a tool edit's two files its own way**
  (`packages/desktop/src/main/desktopToolEditApproval.ts`,
  `packages/extension/src/frontend/approval/VscodeToolEditApprovalHost.ts`):
  a persistent directory with an untitled hand-off in the extension, a
  temporary directory per request on the desktop, each host's presentation.
- **The JSON Schema provider rules in the tool-schema conversion**
  (`packages/harness/src/tools/core/toolSchema.ts`) are vendor rules, but
  the harness records the converted schema as the run's tool definition.
  Lowering it in llm would make the recorded schema differ from what the
  model saw.
