# The terminal UI after the 2026-12-18 sweep: what still needs the owner

Date: 2026-12-18
Status: proposed
Origin: the Friday terminal sweep (`packages/cli/src/tui`,
`packages/cli/src/chat/tui`, the headless `texra run` output, the CLI
flags, help text and exit codes). It decided the open terminal entries of
`2026-12-15-terminal-left-open.md`, `2026-12-17-ui-left-open.md`,
`2026-12-12-one-interaction-left-open.md` and
`2026-12-12-ui-owners-left-open.md`; each entry says how in its own note.
It then read the CLI code merged since 2026-12-16 (#15697, #15700, #15702,
#15703, #15705, #15706) and scanned `packages/cli/src` for glyphs,
colours and borders outside `tui/ui/`, status colours not read from
`TONE_PAINT`, and sentences written in two hosts.

## Open

1. **A compact proposal card can be taller than its rows.** The card's
   metadata block (`agentProposalMetadataLines`,
   `packages/cli/src/chat/tui/modals/AgentProposal.tsx`) is counted but
   never bounded: the prompt below it shrinks to one row, and the block
   prints whole. An Ink render of a proposal with a working directory and
   two input files prints 7 rows into 6 at 80 columns and 9 into 6 at 40,
   most of them the wrapped `DELEGATION_APPROVAL_COPY.cliExplanation`. A
   card that fits needs a rule for which metadata lines a short card
   keeps (the explanation restates the `y` and `a` hints the title row
   already shows), which changes what the card says.
   Checked 2026-12-19, still open (entry 1 of
   `2026-12-19-one-interaction-left-open.md`): the title row drops key
   hints at narrow widths, so there the explanation is the only place
   `a` is stated.
2. **Adjacent thoughts read as one row on the web and as several in the
   terminal** (entry 1 of `2026-12-17-ui-left-open.md`). Neither design is
   clearly simpler. A joined row from the projector changes the transcript
   row model both hosts read, and the web's grouping lives in
   `packages/texra/src/ui/progress/turnLayout.ts`, which PR #15711 holds;
   holding a thought back in the terminal changes what the live region
   keeps, which wants a real terminal to judge.
   Checked 2026-12-19 and still open, for the same reasons.

## Held by open PRs

- **The model access line says "signed out"**
  (`packages/cli/src/chat/tui/apiStatus.ts`, PR #15710), where
  `texra auth <provider> status` and the settings row now say
  `ACCOUNT_LIST.signInNeeded`. Once #15710 merges, the line can read the
  same word.
  Landed: #15710 removed the branch (no line could reach it); the lines'
  remaining words read `PLAN_SETUP` in `copy/modelAccess.ts` since
  2026-12-19.
- **`/help`'s goal-mode sentence**
  (`packages/cli/src/chat/tui/commands/helpText.ts`) states what the plan
  card's `PLAN_GOAL_COPY.cliNotice` says, in other words. The copy module,
  `packages/texra/src/ui/copy/delegationApproval.ts`, is held by PR #15708.
  Still held on 2026-12-19.
