# Web UI beside the kit: what the 2026-12-07 sweep left open

Date: 2026-12-07
Status: proposed

Origin: the scheduled sweep for web UI written beside the kit
(`packages/texra/src/ui/`, the desktop renderer, the trace viewer). The UI
merged since 2026-12-05 (#15380, #15388, #15395, #15411) and the two
refactors of how a tool call is shown and of the run lifetime (#15408,
#15409, neither of which touches a web view) add no raw element where a
`@ui/wa` component exists, no hand-built chip, badge or spinner, and no
literal where a token of the same value on every host exists. Every
`<wa-spinner>` comes from `renderSpinner`, every status badge takes
`toneVariant`, and the colour, radius, weight, line height, transition and
outline literals left are the tokens' own definitions or a deliberate
`0` / `50%`. The PR that adds this note deletes `--line-height-relaxed` and
`--border-radius-small`, two second names for `--line-height-normal` and
`--border-radius` (`packages/texra/src/ui/styles/litStyles.ts`), and gives
the model's run-mode word one owner (`MODE_LABELS` in
`packages/texra/src/shared/model/modelPicker.ts`). The open entries of
`.agents/docs/proposed/simplification/2026-12-06-declaration-groups-left-open.md`,
`.agents/docs/proposed/simplification/2026-12-05-pointer-only-controls-left-open.md`,
`.agents/docs/proposed/simplification/2026-12-04-ui-owners-left-open.md` and
`.agents/docs/proposed/simplification/2026-11-30-ui-kit-bypasses-left-open.md`
still stand.

## Open

1. **Three size tokens have one consumer each.** `--height-small` (100px,
   `progress/fileSelectStyles.ts`), `--height-large` (300px,
   `progress/styles/toolUseStyles.ts`) and `--height-xlarge` (400px,
   `progress/components/PlanView.ts`) are scroll caps no host varies. As
   literals at their one rule they would say what they cap; as tokens they
   read as a scale. Which reading the kit wants is a design call.
   Landed 2026-12-15: literals. Each cap is written at its one rule
   (`max-height: 100px`, `300px`, `400px`) and the three tokens are gone
   from `litStyles.ts`; no host set them.
2. **Fixed sizes that equal a token only at its fallback.** A script
   stage's row (`min-height: 28px`, `progress/components/ScriptStage.ts`),
   the new-task mark (24px, `progress/components/NewTaskHero.ts`) and the
   dock's tab strip (34px, `packages/desktop/src/renderer/dockStyles.css`)
   match `--control-size-m`, `--control-size-s` and `--height-header` at
   their fallbacks, but the desktop palette sets those to 24px, 24px and
   44px (`styles/standalonePalette.css`) and the extension sets its control
   sizes to 20px, 22px and 24px. Reading the token moves the box on at least
   one host (the 28px row on both), so whether these rows follow the host's
   control scale is a design call per site. A log banner's compact header
   (26px, `progress/styles/logEntryStyles.ts`) matches no token at all.

## Checked and declined

- **A launch attachment as `wa-tag with-remove`**
  (`packages/texra/src/ui/progress/components/LaunchAttachments.ts`). The
  tag's own remove button takes no focus, so the chip would need the key
  handling `runGrantChips.ts` writes for its tags; the hand-built chip's
  remove is a focusable `renderIconActionButton` today.
- **The command palette's rows as `.btn-ghost.is-row`**
  (`packages/desktop/src/renderer/styles.css`). A palette row has two lines
  and grows; the kit's row is one line at `--row-height` and truncates.
- **The trace viewer's step scrubber as a Web Awesome slider**
  (`packages/trace-viewer/src/index.html`). The kit registers no slider,
  and a native range input in a plain footer is not a kit skin bypassed.
- **A plugin's tool names through `renderStatusBadge`**
  (`settings/components/plugins/PluginCard.ts`). They are a filled list of
  names, not a status, and the helper's tag is the quiet appearance.
- **The run row's idle dot, the desktop's unsaved dot and the empty
  workspace's bullet as `.status-indicator`** (`RunTab.styles.ts`,
  `packages/desktop/src/renderer/styles.css`). They are 6px and 5px against
  the indicator's 7px, and none shows a tone.
- **The theme push and `onWaColorSchemeChange`** (entry 2 of the
  2026-11-30 note) stay as they are this run: the push starts in
  `packages/desktop/src/renderer/main.ts`, which an open PR edits.
