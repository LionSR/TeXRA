# Web UI beside the kit: what the 2026-12-15 audit left open

Date: 2026-12-15
Status: proposed

Origin: the scheduled audit for UI written beside the kit (custom icons,
inline styles, one-off components, terminal layout done by hand). It read
the UI merged since the 2026-12-14 sweep (#15530, #15531, #15532, #15533,
#15535, #15543) and scanned the web kit's consumers
(`packages/texra/src/ui`, `packages/desktop/src/renderer`,
`packages/trace-viewer`) for a raw `<wa-badge>`, `<wa-tag>`, `<wa-icon>`
and `<wa-tooltip>`, an inline `style=`, a custom SVG and a native `title`
passed through a kit helper. The maker's marks of #15530 and #15532 are one
table (`wa/makerMarks.ts`) drawn by `waIcon`, not a second icon path. The
terminal changed only in its sign-in commands and approval state since the
2026-12-14 note; no glyph, colour or border moved.

The PR that adds this note:

- has a labeled button's hint be a `wa-tooltip`: `renderLabeledActionButton`
  and `renderDisclosureToggle` (`wa/actionButtons.ts`,
  `wa/settingsSection.ts`) no longer take a native `title`. The LaTeX page's
  Reset, Apply, Apply all and Install in terminal buttons and the labeled
  Copy button gave one, as did the desktop rail's Search, project and
  recent-project rows (`packages/desktop/src/renderer/desktopShell.ts`); a
  provider's disclosure toggle gave "Expand
  settings", which its chevron and `aria-expanded` already say. Install in
  terminal now shows the command it runs on both the LaTeX and the Plugins
  page (entry 5 of `2026-12-14-ui-kit-bypasses-left-open.md`);
- gives `renderStatusBadge` (`wa/statusIcons.ts`) the status's `tone`, from
  which it draws the mark and the variant: an account that needs a sign-in
  coloured its warning glyph by hand, a plugin's problem tag left the same
  glyph uncoloured, and a tool call's status badge passed its own mark;
- names a plan's usage meters once (`PLAN_USAGE`, `copy/subscriptionUsage.ts`):
  the status bar said "Subscription usage" and Settings "Plan usage", and
  the status bar's window bars were named by the window alone;
- centres the LaTeX page's copy button on its install button's row;
- adds Subscriptions and LaTeX scenes to the design harness
  (`packages/desktop/design-harness/scenes/settings.ts`).

## Open

1. **A request card's keyed buttons keep a native `title`.** Approve,
   decline and the plan card's goal button state their key and take no
   `id`, so the kit falls back to `title`
   (`progress/components/BaseRequestPanel.ts` says why: a new card focuses
   the button, and a tooltip shown on focus would cover the evidence above
   it). A tooltip that opens on hover only would let the kit drop the
   fallback; `wa-tooltip`'s `trigger` takes `hover`, so it is one option on
   the anchor and a visible call.
2. **An icon with a hover-only native `title`**: the model list's key and
   warning marks (`settings/components/profile/ModelSelectionList.ts`), the
   task row's maker mark (`progress/components/RunTab.ts`) and the green
   check of `renderSetStatusIcon`. Each also carries `label`, so the words
   reach assistive technology; a pointer on a touch screen gets none.
   `renderTooltipAnchor` would make each a tab stop, which entry 2 of
   `2026-12-09-hover-hints-left-open.md` declined for the same marks'
   neighbours.
3. **The account row's avatar sizes itself** (`wa-avatar { --size: 2rem }`,
   `settings/components/profile/SubscriptionAccountRow.ts`): the kit's only
   avatar, so there is no second reader for a token yet.
4. **"Not found" beside a red mark** on a missing LaTeX dependency
   (`settings/tabs/LaTeXTab.ts`) is a neutral tag next to the danger glyph
   that already says it. Whether the row needs both is a visible call.

Entries 1 to 4 and 6 of the 2026-12-14 note are unchanged.
