# The UI and CLI after the 2026-12-18 sweep: what is left

Date: 2026-12-18
Status: proposed
Origin: the Friday scheduled audit for UI written beside the kit (web
components, the desktop's light DOM, the Ink terminal). The 2026-12-21
note drain settled the rest of this note; the one part it could not reach
is below, and the rest of the text is in git history.

## Open

1. **The run's context files disclosure keeps its own `wa-details` skin.**
   `.context` (`packages/texra/src/ui/progress/progressAppStyles.ts`) is
   Web Awesome's default frame with its own radius. The queued messages
   and the Activity panel now take `.panel-collapsible` and the proposal
   card's disclosures `.collapsible-quiet`; `.context` takes
   `.panel-collapsible` too once its markup in
   `packages/texra/src/ui/progress/ProgressApp.ts` can change (PR #15773
   held that file on 2026-12-21), and its rule goes.
