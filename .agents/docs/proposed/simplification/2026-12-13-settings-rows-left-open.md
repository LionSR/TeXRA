# Settings rows and sections built beside the kit: open items

Date: 2026-12-13
Status: proposed
Origin: the scheduled audit for UI written beside the kit, runs of
2026-12-12 to 2026-12-14, which built a settings row once
(`renderSettingsRow`, `packages/texra/src/ui/wa/settingsSection.ts`) and
spelled the tabs' sections one way. This note keeps what those runs left
open; the rest of their text is in git history.

## Open

Each item moves what a settings page shows by a few pixels or a type size,
so each wants the design harness's settings scenes
(`packages/desktop/design-harness/scenes/settings.ts`) side by side.

1. **Two rows still write the row skeleton by hand.** A recommended
   VS Code setting (`renderSettingCard`,
   `packages/texra/src/ui/settings/tabs/LaTeXTab.ts`) holds the config key
   and value between its label and help, and a subscription's account row
   (`packages/texra/src/ui/settings/components/profile/SubscriptionAccountRow.ts`)
   has a label that is a live region holding a status mark.
   `renderSettingsRow` takes a label string and a help; passing the key and
   value as `help` moves them into the help's type, and a template label
   would cover both at the cost of a second label shape for two sites.
2. **A subscription section and the two Models lists keep their own
   wrapper** (`<section aria-labelledby>` in
   `packages/texra/src/ui/settings/components/profile/SubscriptionSection.ts`,
   `.provider-keys-section` in `ProviderKeyList.ts`,
   `.model-selection-section` in `ModelSelectionList.ts`). The first is a
   landmark with a note between heading and rows; the other two carry a
   margin the tab could own.
3. **The helper model's select repeats its label and help in hidden
   slots** (`ModelSelectionList.ts`) where the choice row describes its
   group with `aria-describedby`. One way for a self-labelled control to
   take the row's help would let `renderSettingsRow` hand both the id.
