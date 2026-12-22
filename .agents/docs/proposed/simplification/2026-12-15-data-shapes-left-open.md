# Data shapes the daily audit verified and did not land: open items

Date: 2026-12-15
Status: proposed
Origin: the scheduled data-structure audit, which each morning runs three
read-only scans (the harness and llm, the app, the four hosts) for a fact
stated twice, one state spelled as several fields, and fields no code reads,
lands what fits a PR and records the rest. This note covers its runs from
2026-11-18 to 2026-12-15 and replaces the daily notes, whose text is in git
history. Every item below was checked against `main` at `825b3ab`: its files
and symbols exist, and no later run took it. Later runs dropped the items
that landed or that an older note holds, so the numbers are not stable.

## Open

### Waits on a decision: app wire shapes and product behavior

19. **A declined request takes a note on the web and not always in the
    terminal.** Not a shape. The web request card always offers a note on a
    decline (`packages/texra/src/ui/progress/components/BaseRequestPanel.ts`),
    while the terminal offers one only where the kind declines with a note
    the agent reads (`packages/cli/src/chat/tui/modals/ConfirmCardState.ts`):
    a question's Skip takes a note on the web and none in the terminal.

### Small, or not clearly simpler

Each was verified and is a few lines; take one with other work in its file.
