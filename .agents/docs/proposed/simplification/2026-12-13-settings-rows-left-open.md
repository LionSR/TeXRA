# Settings rows built beside the kit: what the 2026-12-13 audit left open

Date: 2026-12-13
Status: proposed

Origin: the scheduled audit for UI written beside the kit (custom icons,
inline styles, one-off components, terminal layout done by hand). It read
what merged since the 2026-12-12 audit (#15474, #15478) and the six audit
PRs open that morning, and scanned the web kit, the desktop renderer, the
trace viewer and the terminal client for a custom SVG, colour literal,
inline style, raw `<wa-icon>`, native control or terminal glyph: none that
an earlier note does not name. It then took the open entries of
`2026-12-12-ui-owners-left-open.md` that a screenshot can verify.

The PR that adds this note:

- builds a settings row once (`renderSettingsRow`,
  `packages/texra/src/ui/wa/settingsSection.ts`): the toggle, number and
  choice rows each wrote the skeleton, and the Git tab's identity fields,
  a provider's custom endpoint and switch, and the helper model wrote rows
  of their own with three label widths (entry 1 of the 2026-12-12 note).
  The provider switch now binds `.checked` with `live`, so a rejected write
  shows the saved state again;
- spells the Privacy and Approval sections as the other tabs do, the
  heading inside `.settings-section`, and drops `.category-section`
  (entry 2);
- budgets the attached-task view's notice by the rows it wraps to and
  bounds its composer to the one row counted for it
  (`packages/cli/src/chat/tui/forms/TasksForm.tsx`, entry 7);
- adds Git, API keys and Models scenes to the design harness
  (`packages/desktop/design-harness/scenes/settings.ts`), which had no
  scene to compare these pages in.

Entry 2 of `2026-12-07-recurring-icons-left-open.md` (an icon-only button's
hint restated beside its label) had already landed: `renderIconActionButton`
shows the label unless `tooltip` words it otherwise.

## Open

1. **Two rows still write the skeleton**: a recommended VS Code setting
   (`packages/texra/src/ui/settings/tabs/LaTeXTab.ts`), whose text block
   holds a key and a value between label and help, and a subscription's
   account row
   (`packages/texra/src/ui/settings/components/profile/SubscriptionSection.ts`),
   whose label is a live region holding a status mark. `renderSettingsRow`
   takes a label string; a template label would cover both, at the cost of
   a second label shape for two sites.
2. **A subscription section and the two Models lists keep their own
   wrapper** (`<section aria-labelledby>`, `.provider-keys-section`,
   `.model-selection-section`). The first is a landmark with a note between
   heading and rows; the other two carry a margin the tab could own.
3. **The helper model's select repeats its label and help in hidden
   slots** (`ModelSelectionList.ts`) where the choice row describes its
   group with `aria-describedby`. One way for a self-labelled control to
   take the row's help would let `renderSettingsRow` hand both the id.

Entries 3 to 6, 8 and 9 of the 2026-12-12 note are unchanged: each needs
the real window or a wording decision.
