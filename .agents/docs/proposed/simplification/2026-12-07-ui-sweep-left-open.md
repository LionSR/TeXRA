# Fixed sizes beside the kit's size tokens: open items

Date: 2026-12-07
Status: proposed
Origin: the scheduled sweep for web UI written beside the kit
(`packages/texra/src/ui/`, the desktop renderer, the trace viewer), run of
2026-12-07, with the row heights the same audit recorded on 2026-11-22 and
2026-11-28. This note keeps what is still open of them; the earlier text is
in git history.

## Open

1. **Fixed sizes equal a token only at its fallback, or equal none.** A
   script stage's row (`min-height: 28px`,
   `packages/texra/src/ui/progress/components/ScriptStage.ts`), the
   new-task mark (24px,
   `packages/texra/src/ui/progress/components/NewTaskHero.ts`) and the
   dock's tab strip (34px, `packages/desktop/src/renderer/dockStyles.css`)
   match `--control-size-m`, `--control-size-s` and `--height-header` at
   their fallbacks, but the desktop palette sets those to 24px, 24px and
   44px (`packages/texra/src/ui/styles/standalonePalette.css`) and the
   extension sets its control sizes to 20px, 22px and 24px. A log banner's
   compact header (26px,
   `packages/texra/src/ui/progress/styles/logEntryStyles.ts`) and the fixed
   row heights in the desktop's `packages/desktop/src/renderer/styles.css`
   match no token on both hosts (`--row-height` is 24px in the extension
   and 30px on the desktop). Reading a token moves the box on at least one
   host (the 28px row on both), so whether each row follows the host's
   control scale is a design call per site, checked in both themes and
   both hosts.

## Checked and left

- **A launch attachment as `wa-tag with-remove`**
  (`packages/texra/src/ui/progress/components/LaunchAttachments.ts`): the
  tag's own remove button takes no focus, so the chip would need the key
  handling the run's grant chips write for their tags; the hand-built
  chip's remove is a focusable `renderIconActionButton` today.
- **The command palette's rows as `.btn-ghost.is-row`**
  (`packages/desktop/src/renderer/styles.css`): a palette row has two lines
  and grows; the kit's row is one line at `--row-height` and truncates.
- **The trace viewer's step scrubber as a Web Awesome slider**
  (`packages/trace-viewer/src/index.html`): the kit registers no slider,
  and a native range input in a plain footer is not a kit skin bypassed.
- **A plugin's tool names through `renderStatusBadge`**
  (`.catalog-tool-badge` in
  `packages/texra/src/ui/settings/components/plugins/PluginCard.ts`): they
  are a filled list of names around a `<bdi>`, not a status, and the
  helper's tag is the quiet appearance.
- **The run row's idle dot, the desktop's unsaved dot and the empty
  workspace's bullet as `.status-indicator`**: they are 6px and 5px
  against the indicator's 7px, and none shows a tone.
