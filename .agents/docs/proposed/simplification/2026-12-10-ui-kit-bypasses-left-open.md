# Web UI beside the kit: what the 2026-12-10 sweep left open

Date: 2026-12-10
Status: proposed

Origin: the Thursday UI sweep for web UI that goes around the kit
(`packages/texra/src/ui`, `packages/desktop/src/renderer`,
`packages/trace-viewer`). It read what merged since 2026-12-08 (#15433,
#15437, #15439, #15440, #15444) and the open entries of the `*ui-sweep*`,
`*kit-bypasses*`, `*one-interaction*` and `*declaration*` notes. Every
other open entry there still needs a design decision and is unchanged.

The PR that adds this note:

- decides the view's pop-out action once (`windowAction`,
  `packages/texra/src/ui/progress/windowAction.ts`), read by the shell
  header's menu and the task drawer's footer (entry 1 of
  `2026-12-09-one-interaction-left-open.md`);
- builds a menu of actions behind an icon button once
  (`renderActionMenu`, `packages/texra/src/ui/wa/actionMenu.ts`): the shell
  header, the run header, a run row, a script stage's row, the desktop's
  project row and the dock's pane menu wrote the dropdown, trigger and
  items by hand, and three of them repeated why the trigger's hint goes
  after the dropdown (#15444). The helper places the hint once.

## Open

1. **A settings disclosure draws its own chevron.** `renderDisclosureToggle`
   (`packages/texra/src/ui/wa/settingsSection.ts`, three callers in
   `ProviderKeyList.ts` and `ModelSelectionList.ts`) is a raw `wa-button`
   with a hand-placed `chevron-right` and a hand-wired `title`, where
   `renderLabeledActionButton({ expanded })` draws and turns the chevron.
   The kit's chevron sits in the button's `start` slot rather than inside
   its label, so the gap before the provider name moves, and the provider
   row's "Expand settings" / "Collapse settings" hint would go (the kit
   gives a labeled button none). The design harness has no models scene to
   compare it in; both are visible calls.
2. **Two line heights for reading text.** A person's message
   (`progress/components/UserMessage.ts`) sets `line-height: 1.55` and a
   model's answer (`progress/styles/logEntryStyles.ts`) `1.6`, both at
   `--font-size-reading`; `litStyles.ts` has no reading step. One token
   would move one of the two.
   Landed 2026-12-15: `--line-height-reading: 1.6` (`litStyles.ts`) is
   the reading step, read by both; a person's message moves from 1.55 to
   the answer's 1.6.

## Checked and declined

- **The run header's forked-from chip repeats its text as a `title`**
  (`progress/components/RunHeader.ts`). The chip truncates, so the title
  shows what the box cut off.
- **The tool edit card's Preview PDF menu, the split button and the dock
  tab's context menu** keep their own `wa-dropdown`: a labeled trigger with
  a caret opening from the start edge, a split pair, and a menu anchored at
  the pointer are not a menu behind an icon button.
- **The trace viewer** (`packages/trace-viewer/src/shell.css`) restates no
  kit style: its scrubber footer reads the tokens and nothing else.
