# Web UI beside the kit: what the 2026-12-14 sweep left open

Date: 2026-12-14
Status: proposed

Origin: the Monday sweep for web UI that hand-writes what the kit provides
(`packages/texra/src/ui`, `packages/desktop/src/renderer`,
`packages/trace-viewer`), with the terminal (`packages/cli/src/tui`,
`packages/cli/src/chat/tui`, headless output) as its second theme. It read
the UI merged since 2026-12-12 (#15474, #15478, #15485, #15487, #15494,
#15495, #15496, #15502, #15505, #15509, #15510) and scanned the area for raw
`<button>`, `<select>`, `<input>`, `<wa-button>`, `<wa-icon>`, `<wa-badge>`
and `<wa-tooltip>`; native `title=` hints; colour, size, radius, font-size,
line-height and opacity literals; hand-written truncation, wrapping, button
resets and icon boxes; `:dir(rtl)` flips; and, in the terminal, glyphs,
colours and borders outside `packages/cli/src/tui/ui/` and status colours
not read from `TONE_PAINT`. Every hit not listed below is a token's own
definition, a kit helper's body, a `0` / `50%`, or an entry an earlier note
already holds.

The PR that adds this note:

- has a plugin's and a LaTeX dependency's setup guide, and the
  preformatted text in a script proposal, read `preservedTextDeclarations`
  (`styles/controlStyles.ts`) where each wrote `white-space: pre-wrap`; a
  long word in a guide now wraps at the box's edge;
- gives an icon that points along the line one RTL rule, `.mirror-in-rtl`
  (`styles/controlStyles.ts`), read by the dispatch card's row chevron and
  the run header's breadcrumb separator (each wrote its own `:dir(rtl)`
  flip) and by a nested task's marker in the task list and a script
  call's "opens" chevron, which had none.

## Open

1. **The dispatch card draws its two badges by hand.** #15510 kept two
   `<wa-badge>`s in `progress/components/BackgroundTasksPanel.ts` (the
   running count and the waiting-on-you mark) with their own
   `::part(base)` size and padding, the only hand-written badges in the
   kit's consumers. `renderStatusBadge` (`wa/statusIcons.ts`) is neutral
   and filled; a toned pill would need a `tone` option there, and moving
   the card's two onto it changes their size and fill.
   Landed 2026-12-15: the card draws no badge. Its running count is a
   fact of the summary line (`dispatchSummary` reads `nestedRollupLabel`:
   "2 agents · 1 running · 1 completed"), and what waits on the person is
   the run row's mark and word, "Waiting on you", in the status's tone.
   The two `wa-badge`s, their `::part(base)` sizing and the badge import
   are gone.
2. **The dispatch card's outcome counts have their own words.**
   `dispatchSummary` (`copy/nestedRuns.ts`, #15510) writes "completed",
   "failed" and "stopped", where a run's status reads Completed, Error and
   Stopped (`RUN_STATUS`, `copy/runStatus.ts`) and a tool call's Failed.
   Reading `runStatusLabel` would say "2 error"; which word a count of
   failed runs takes is a wording call.
3. **The terminal words a provider's 5xx failure beside the copy.**
   `transcriptRowBodyLines` (`packages/cli/src/chat/tui/render/transcriptRowLines.ts`,
   #15496) prints "<Provider> returned HTTP <status>. … Ctrl-T for
   details." for a model failure, where every other surface reads
   `errorRowText` / `modelFailureText` (`copy/modelAccess.ts`). The short
   form is deliberate for the elided row; whether `copy/` should own a
   short form every host reads is the call.
   Landed 2026-12-15: no host has a short form. Every elided error row
   in the terminal shows its headline (`errorRowText`) and keeps its
   details behind the reader with the elision marker (`… 4 lines hidden
   (Ctrl-T to view full output)`), as the web row keeps them in a closed
   disclosure; the 5xx branch and its own sentence are gone.
4. **A LaTeX recommended setting's row is built by hand.**
   `renderSettingCard` (`settings/tabs/LaTeXTab.ts`) writes the
   `.settings-row` skeleton because its text column holds the config key
   and value between the label and the help, which `renderSettingsRow`
   (`wa/settingsSection.ts`) does not take. Passing them as `help` moves
   them into the help's type. The subscription's account row
   (`settings/components/profile/SubscriptionSection.ts`) is the same case:
   its label carries a status mark and `aria-live`.
5. **The run-in-terminal button states its command two ways.** The LaTeX
   page's (`LaTeXTab.ts`, `renderInstallActions`) shows "Run: <command>"
   as a native `title` and has no `id`; the Plugins page's
   (`settings/components/plugins/PluginCard.ts`) shows the bare command
   as a `wa-tooltip`. One wording and one hint kind is a visible call.
   Landed 2026-12-15: the Plugins page's form. The LaTeX page's button
   (on a dependency card and on the package-manager banner) takes an
   `id` and shows the bare command as its `wa-tooltip`; "Run: <command>"
   and "Run <manager> installer in a terminal" are gone.

6. **The disclosure chevron does not mirror in RTL.** `renderDisclosureToggle`
   (`wa/settingsSection.ts`) and `renderLabeledActionButton({ expanded })`
   (`wa/actionButtons.ts`) draw a `.disclosure-chevron` that rotates 90°
   when open. Adding `.mirror-in-rtl` would replace that rotation in RTL
   (both rules have the same specificity and the mirror comes later), so
   mirroring it needs a closed-state-only rule; whether it should point
   left when closed is a visible call.
   Landed 2026-12-15: it points left when closed in RTL, as every icon
   that points along the line does. `:dir(rtl) .disclosure-chevron`
   mirrors it, ahead of the open rule, which turns it down in both
   directions (`styles/controlStyles.ts`).

## Checked and left

- **`waIcon(statusGlyph(…))` beside `statusMark`** at ten sites with a
  fixed, never-running tone: `statusMark` would draw the same element, so
  the change moves nothing and removes nothing.
- **`white-space: pre-wrap` left in** `styles/markdownStyles.ts`
  (`.banner-content--model pre`, which has no `overflow-wrap`, so a long
  token overflows the box; the scrolling code-block rule is the separate
  `.markdown-content pre`, which keeps the default `pre`; whether the
  banner should break tokens is a visible call), `progress/styles/logEntryStyles.ts` (the streaming answer breaks
  at word boundaries on purpose; its comment says why) and
  `packages/desktop/src/renderer/styles.css` (light-DOM CSS, which cannot
  interpolate a declaration group, and already writes both lines).
- **The trace viewer** restates no kit style or control.
- **The terminal** names no glyph, colour or border outside
  `packages/cli/src/tui/ui/` beyond the request-card frames and accents the
  2026-12-11 note lists, and every status colour reads `TONE_PAINT`.
