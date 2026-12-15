# One interaction, one implementation: what the 2026-12-09 sweep left open

Date: 2026-12-09
Status: proposed

Origin: the Wednesday UI and CLI sweep for a wording, status label or tone
decided in two places, across the web views and the terminal. It read what
merged since 2026-12-07 (#15422, #15424, #15430, #15431) and the open
entries of `2026-12-08-terminal-left-open.md`,
`2026-12-07-ui-sweep-left-open.md`, `2026-12-04-terminal-left-open.md` and
`2026-12-02-one-interaction-left-open.md`, which all still need a decision
first and are unchanged.

The PR that adds this note:

- has a proposal's ask name its model on every host (`proposalAsk` ends
  with `REQUEST_ASK.proposalModel`, which the web card reads for its
  marked-up ask): the terminal card's "Model: X · Kind: agent" line and the
  headless prompt's "(agent)" and "Model:" line are gone;
- gives a plugin's name with its version one owner
  (`pluginNameWithVersion`, `packages/texra/src/ui/copy/plugins.ts`) and a
  plugin trust request's plain ask one (`pluginTrustAsk`); `texra plugin
  enable` prints the review with `texra run`'s `formatPluginTrustSummary`;
- has a question request's ask join the others in `REQUEST_ASK`, so a
  script's request row says "Answer a question" as the card does;
- reads `skillLoadIssuesLabel` and `WORKING_DIRECTORY_LABEL` where a label
  was restated;
- has the plugin trust card's native-code line take the warning tone
  class instead of naming the bridge token.

## Open

1. **The view's pop-out action is decided twice.** The task drawer's
   footer (`SessionDrawer.ts`) and the header menu (`windowItems` in
   `packages/texra/src/ui/progress/ProgressApp.ts`) each pick the request,
   icon and label ("Back to sidebar" or the open-in-tab command's title)
   from the placement. One helper both read removes the second decision
   with no visible change; it waits for the open PRs that edit both files
   (#15437, #15439). The hand-pluralised "Code (1 lines)" and "1 calls"
   this sweep also found are fixed in #15436.
   Landed 2026-12-10: both read `windowAction`
   (`packages/texra/src/ui/progress/windowAction.ts`).
2. **The terminal's status bar counts requests in its own nouns.** It reads
   "2 approvals", "1 question" or "3 requests" (`approvalQueueStatusKind`,
   `packages/cli/src/chat/tui/panes/statusBarDisplay.ts`), where the web
   rail and a script's stage count what waits on the person as
   "1 waiting on you" (`sectionCountLabel('waiting', …)`). The bar counts
   requests and the rail counts runs, so moving the bar to the rail's words
   changes what it counts: a decision first.
3. **A script request's grant line has a tone only in the terminal.**
   `AgentProposal.tsx` paints `SCRIPT_REQUEST_COPY.grant` in the warning
   tone; the web card's lede (`ProposalRequestPanel.styles.ts`) shows it in
   the body colour. Which one the line is, a warning or a statement, is a
   presentation call.
   Landed 2026-12-15: a statement on every host. The terminal card's
   line reads in the body colour, as the web lede does; the card's frame
   already carries the waiting-on-you tone, and the metadata line's
   `warning` tone, which only this line took, is gone.
4. **What a LaTeX tool is for is worded in three tables.** The settings
   view's dependency cards (`DEPENDENCIES` in
   `packages/texra/src/ui/settings/tabs/LaTeXTab.ts`), `texra doctor`'s
   rows (`health.purpose` in
   `packages/texra/src/shared/constants/latexToolchain.ts`) and the
   dependency banner (`DEPENDENCY_USE`, same file) each describe the same
   tools in their own sentences. One description per dependency on
   `LATEX_DEPENDENCIES` would change what at least two surfaces say.
5. **A pasted text chip reads "+1 lines".** The chip
   (`withPastedText`, `packages/cli/src/chat/tui/input/draftAttachments.ts`)
   is parsed back by `CHIP_RE` and kept in the input history, so its
   spelling is a stored format; singular for one line needs the reader and
   the history it recalls to move together.
   Already done (seen 2026-12-15): the chip reads `+1 line` and `CHIP_RE`
   takes `lines?` (`input/draftAttachments.ts`).

## Checked and declined

- **The rename field in the run row and in the run header** (`RunTab.ts`,
  `RunHeader.ts`): both label it "Task title" and send the same
  `run.rename`, but they are the rail's and the header's edit in place of
  their own title, two sites only.
- **A status mark with its label** (`<span class="status-mark tone-success">`
  in `WelcomePage.ts` and `PluginCard.ts`): two sites, and the icon-only
  marks beside them take different options.
- **The API key list's "Checking status" / "Status unavailable"**
  (`ProviderApiKeyForm.tsx`) beside `resourceStatusSummary`: a row's status
  can be missing from loaded data, which the shared summary reads as
  loaded.
