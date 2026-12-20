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
   Checked 2026-12-19, still open: the title row drops key
   hints at narrow widths, so there the explanation is the only place
   `a` is stated.

## Also open

- **`/help`'s goal-mode sentence**
  (`packages/cli/src/chat/tui/commands/helpText.ts`) states what the plan
  card's `PLAN_GOAL_COPY.cliNotice` says, in other words.
