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
3. **A pasted image is named at render time.**
   `packages/texra/src/shared/utils/pastedImageName.ts` reads `Date.now()`,
   so the host checks the name again. The composer writes the `[name]` chip
   into the draft as the paste lands, before the host answers; naming on
   the host makes the chip wait for that answer, which is a change to the
   composer and not a move.

### A decision first: what a run shows on each surface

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

### A decision first: tool cards and approvals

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

48. **The extension keeps its own first-run flag** (`WELCOME_SHOWN_KEY`,
    `packages/extension/src/extension.ts`) beside the app's onboarding
    funnel (`packages/texra/src/controllers/onboarding/onboardingFunnel.ts`),
    whose flags are user-scoped. A person who finished onboarding in the
    desktop or the terminal still gets the launcher revealed once in VS
    Code. Decision: should the reveal read the funnel's state?
