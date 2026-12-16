# Callback types and the caption block: open items

Date: 2026-11-28
Status: proposed
Origin: the scheduled audit for ad hoc implementations, run of 2026-11-28
over the harness, llm, the app and the three hosts, which named the
callback types written out at each implementer and gave the caption
declarations one block (`captionDeclarations`). It found no large
mechanical consolidation left in any package. This note keeps what that
run left open; the rest of its text is in git history.

## Open

1. **The `--font-size-sm` with `--color-text-secondary` pairing is still
   written per rule** (the desktop's sheets under
   `packages/desktop/src/renderer/` and about nine Lit sheets). It is a
   different size from the caption block, so it was left alone; its own
   declaration block beside `captionDeclarations` is the matching step,
   kept separate so no rule changes size unnoticed. No visible change.
2. **"Report a failure, pass an interrupt" is written per host.** Two
   owners answer an interrupt-only cause with `Effect.void` and two raise
   the interrupt again, so one app owner needs that behaviour decided
   before the roughly fifteen sites move onto it.
