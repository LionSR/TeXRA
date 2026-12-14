# Data shapes the 2026-12-14 audit verified and did not land

Date: 2026-12-14
Status: proposed
Origin: the 2026-12-14 scheduled data-structure audit, read on `main` at
`3eb2415`. Its PR lists what landed. Three read-only scans covered the
harness and llm, the app, and the four hosts; they returned twenty-two
candidates, of which eight landed and the rest are below. Each was checked
against its producers and readers and held back for the reason given. All
three scans again reported their scope close to exhausted.

## 1. `AgentConfig.skills` is optional while its sibling lists default to `[]`

`packages/harness/src/shared/schemas/agentConfig.ts`: `tools`,
`inputFiles`, `contextFiles` and `mediaFiles` decode with a `[]` default;
`skills` is `Schema.optional`, and three readers write `?? []`
(`packages/harness/src/agent/runtime/loop/runLoop.ts`,
`packages/harness/src/agent/runtime/loop/step.ts`,
`packages/texra/src/controllers/session/surfaceLaunch.ts`).

Held back: the producers that build an `AgentConfig` literal were not
counted, and the schema is a stored `run.config` row on the schemas entry.
A stored row without the field still decodes under a default, so no version
bump is needed; the net line count is unverified.

## 2. The dashboard card's `setup` renames `actions` to `installActions`

`packages/texra/src/controllers/settingsView/ToolDashboardData.ts` copies
six fields one by one into the wire `ToolDashboardItemSchema.setup`
(`packages/texra/src/shared/settingsView/settingsViewMessages.ts`), only to
rename `ToolPluginSetup.actions`. Naming the wire field `actions` lets the
producer spread the card's setup. About six lines.

Not taken: a settings-view wire rename for six lines.

## 3. `desktopCommandPaletteShortcut` restates a palette entry's label and accelerator

`packages/desktop/src/renderer/desktopShortcutRegistry.ts` repeats
`shortTitle ?? title` and `toElectronAccelerator` from `paletteEntries`
(`packages/desktop/src/shared/desktopCommandSurface.ts`). Held back: the
palette command is not a `DesktopCommandId` and has no icon, so one
`paletteEntry(id)` for both needs an optional icon; about six lines.

## 4. Smaller, each under six lines

- `EditorFileEntry` (`packages/desktop/src/renderer/editorTree.ts`)
  restates the wire `entries` element of
  `packages/texra/src/shared/session/sessionFrames.ts` and turns
  `isDirectory` into a `kind`.
- `StatusBarChrome.subscriptionProbeFailed`
  (`packages/cli/src/chat/tui/panes/statusBarDisplay.ts`) is true only when
  `modelAccess` is undefined; one `'probeFailed'` value would say both.
- `ReturnKeyInput` (`packages/cli/src/tui/inputKeys.ts`) and `TextInputKey`
  (`packages/cli/src/chat/tui/input/textInputBindings.ts`) restate fields
  of Ink's `Key` by hand.
- `DeclarationSchema`
  (`packages/harness/src/agent/runtime/run/recordedRequest.ts`) restates
  llm's tool-definition schema, which llm does not export.

## Still open from earlier notes

`2026-12-13-data-shapes-left-open.md` items 1 to 5;
`2026-12-12-data-shapes-left-open.md` items 1, 2 and 4;
`2026-12-11-data-shapes-left-open.md` items 1 to 3; the earlier notes'
lists in `2026-12-13-data-shapes-left-open.md` "Still open from earlier
notes".
