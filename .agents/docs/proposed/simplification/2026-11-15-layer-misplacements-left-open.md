# Logic in the wrong layer, first audit: open items

Date: 2026-11-15
Status: proposed
Origin: the first run of the scheduled audit for abstraction-layer
violations, on 2026-11-15, with entries it added until 2026-11-21. Of its
twelve items, eight landed. Three of the other four are carried, with what
later runs learned, by the open-items notes of the daily layer audit and of
the layers sweep in this directory: the transcription credential, the
delegated Claude Code tool names in the shared transcript, and the terminal
title's own reading of session activity. This note keeps the one item no
later note carries. Read against the tree at `825b3ab`.

## Open

1. **The status bar's task cost is a bare amount.** `taskCostSegment`
   (`packages/cli/src/chat/tui/panes/statusBarDisplay.ts`) prints
   `formatCostUsd`, while `/status`
   (`packages/cli/src/chat/tui/sessionStatus.ts`) reads `usageCostLabel`
   (`packages/texra/src/ui/copy/modelAccess.ts`), which adds the route ("$x
   via …"). The bar shows the access mode in its own segment, so whether the
   cost segment should carry the route too is a layout decision for a narrow
   terminal.
