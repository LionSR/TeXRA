# The terminal's approval cards after their row counts moved: what is left open

Date: 2026-12-04
Status: proposed
Origin: the Friday terminal sweep. The PR that adds this note gives each
approval card's chrome rows one owner: `ConfirmCard`
(`packages/cli/src/chat/tui/modals/ConfirmCard.tsx`) takes the card's rows
and hands its body the rest, and the question card reads
`borderedPanelChromeRows`. An Ink render of every card at widths 30, 50, 80
and 120 and heights 6, 9, 14, 24 and 40, before and after, is identical
except where the old sums were wrong (entry 10 of
`2026-11-27-ui-kit-bypasses-left-open.md`).

## Open

1. **Two cards restate one compact threshold.** `ToolEditRequest.tsx` and
   `PlanRequest.tsx` each turn compact at nine rows or fewer; the other
   cards never do. `ConfirmCard` could decide `compact` from the rows it
   now takes, but the bash, plugin, retry and proposal cards would then
   turn compact on a short terminal too: a visible change, so the owner's
   call.
   Landed 2026-12-15: `ConfirmCard` decides it (`isCompactConfirmCard`,
   `modals/ConfirmCardState.ts`, nine rows or fewer) and hands its body
   `compact`; the bash, plugin trust and proposal cards turn compact on a
   short terminal too, and the bash and plugin trust cards' text bodies
   draw no margins or scroll hints there, as the plan and edit cards'
   already did. The proposal card's body, in a file open PR #15554
   changes, still draws them (entry 1 of `2026-12-15-terminal-left-open.md`).
   The question card, which is not a `ConfirmCard`, keeps its own ten-row
   threshold.
2. **A text body keeps a row for its scroll hint while the rejection note
   is open.** The hint row hides while the note owns the keys, so a
   scrolling bash or plan body shows one row fewer than fits with the note
   open (never more than fits). Giving the row back needs the body to know
   it scrolls before it decides its line count.
3. **The retry card's guidance line** ("Press k to use your own API key for
   this retry.", `RetryRequest.tsx`) restates the `k` key hint the footer
   already shows, including on a narrow card (the card keeps its first
   extra key). Dropping it changes what the card says.
   Gone 2026-12-15: the retry card itself was removed with the turn's
   retries moving into memory (#15534).

## Checked and left

- The decisions in `2026-12-02-one-interaction-left-open.md` (one frame
  tone for every card, which predicate folds a turn, the headless "Script
  agent request:" prefix), entry 2 of
  `2026-12-03-responsibility-audit-left-open.md` (the proposal's two line
  lists and their file caps) and entries 1, 2 and 5 of
  `2026-12-03-layer-audit-left-open.md` still need a decision first.
- The question card's "Question" title when a question has no header: the
  web card shows no chip there, a presentation choice per host.
