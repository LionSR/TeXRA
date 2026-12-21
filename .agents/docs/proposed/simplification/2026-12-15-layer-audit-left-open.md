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
The run of 2026-12-18 closed five items (the coding agents' model lists,
the search tools named in the turn layout, the stage list's second reading
of "working", the delivery family decided in three files, the walkthrough's
wording) and dropped two that no longer held: both painters already read
`TOOL_NO_OUTPUT` for the "no output" marker, and the desktop's shell state
module is read by its main process too. The 2026-12-21 pruning dropped
what had landed or was held by an older note, and the lists were
renumbered. The drain of 2026-12-21 settled every item outside the web UI
and the terminal but the image limits; its refusals are in
`.agents/docs/refuted-candidates.json`.

## Open

### No decision needed

2. **The image limits of two protocols are not established.** `IMAGE_LIMITS`
   (`packages/llm/src/protocol.ts`) has a row per protocol. Only the
   Anthropic row is sourced (8000 px, and 2000 px in a many-image request).
   The OpenAI Responses and Google Interactions rows carry the same numbers
   over and say so in the table. Replace them with each provider's
   documented limits, from a source the repo can cite; GPT and Gemini
   behaviour then changes there and nowhere else.
3. **The trace viewer names the page by the run's identity and the tab by
   its title.** `traceDisplayName` (`packages/trace-viewer/src/traceFrames.ts`)
   reads `runIdentityName`; the run tab paints `run.title`, which a
   `run.description` row replaces
   (`packages/harness/src/shared/session/sessionViewUpdate.ts`). The page
   title and the shell header differ from the tab for a described run. The
   title rule needs the run's record, so the fix is the page reading the
   mounted shell's session view, not a second reading of the rows.
4. **The ChatGPT plan's name is decoded in UI copy.** `CHATGPT_PLAN_NAMES`
   (`packages/texra/src/ui/copy/modelAccess.ts`) reads the
   `chatgpt_plan_type` claim that llm takes from the token
   (`packages/llm/src/oauth/chatgpt/chatgptProvider.ts`). The vocabulary
   belongs beside the claim. Left because the plan name also feeds the
   settings view's badge wording, which has its own look.
5. **A pasted image is named at render time.**
   `packages/texra/src/shared/utils/pastedImageName.ts` reads `Date.now()`,
   so the host checks the name again. The composer writes the `[name]` chip
   into the draft as the paste lands, before the host answers; naming on
   the host makes the chip wait for that answer, which is a change to the
   composer and not a move.
6. **The run tab reads a model's provider off its string (2026-12-17).**
   `packages/texra/src/ui/progress/components/RunTab.ts` falls back to
   `run.model.split('/')[0]` for a reference the catalog lacks, such as
   `google/antigravity`. One reader.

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
38. **Why an ended run takes no message is said on the web only.**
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
44. **Switching an installed plugin is decided per host.** The settings card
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
45. **The terminal turns a chat approval policy into run grants.**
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
49. **Two launcher requests have no desktop binding.** `useCurrentFile` and
    `addOpenedFiles` are the shared window body's
    (`packages/texra/src/controllers/session/openGuiWindow.ts`), over an
    optional `editor` binding with `currentFile` and `openedFiles`. The
    extension binds it; the desktop binds none and rejects both. Decision:
    does the desktop offer these buttons?
