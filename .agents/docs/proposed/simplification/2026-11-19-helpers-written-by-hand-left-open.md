# Helpers written by hand: open items

Date: 2026-11-19
Status: proposed

Origin: the scheduled audit of 2026-11-19 for duplicated logic and
hand-written versions of what Effect or an existing helper already
provides. What it and the passes recorded after it landed is in git
history, and its checked-and-declined candidates are in
`.agents/docs/refuted-candidates.json`. One item is still open, a web UI
change. Checked against the tree on 2026-12-20.

## Open

1. **`:host { display: block; }` is repeated in 37 files** of
   `packages/texra/src/ui/`, all but one of them Lit components and sheets
   under `progress/components/` and `settings/`. The `designTokens, commonViewStyles`
   pair already has one owner (`TexraElement` and `TexraSignalElement` in
   `packages/texra/src/ui/litBase.ts`); the host rule does not.
   - It cannot go into `designTokens` or the base classes: inline and flex
     hosts extend them and would change.
   - A shared `hostBlock` sheet, added to the components that want it,
     would hold it once.
   - It needs a visual check of both webviews, which an unattended run
     cannot do.
