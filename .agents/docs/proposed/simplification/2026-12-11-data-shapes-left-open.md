# Data shapes the 2026-12-11 audit verified and did not land

Date: 2026-12-11
Status: proposed
Origin: the 2026-12-11 scheduled data-structure audit, read on `main` at
`cb292f5`. Its PR lists what landed. Three read-only scans covered the
harness and llm, the app, and the four hosts; they returned twenty-two
candidates, of which fourteen landed and the rest are below. Each was
checked against its producers and readers and held back for the reason
given.

## 1. `ToolDefinition.description` is optional and four readers fill it in

`packages/harness/src/shared/schemas/toolDefinition.ts`: both producers in
the harness set a description (`defineTool` requires one, the MCP adapter
writes a sentence when the server gives none), yet
`packages/harness/src/tools/catalogEntries.ts` and
`packages/harness/src/tools/codemode/declarations.ts` (twice, and the
discovery listing beside it) each write `description ?? ''`.

Held back: a native plugin's hand-written tool is checked for a `name`
alone (`packages/harness/src/tools/nativePlugins.ts`), so a required
description is a rule on the plugin surface, which the owner decides. This
audit made the type an interface with no catch-all key; the four fallbacks
go when the check asks for the field.

## 2. `AsyncListFormProps.isEmpty` restates what the list answers

`packages/cli/src/chat/tui/forms/_shared/ListForm.tsx`: two of eight
pickers pass it (`packages/cli/src/chat/tui/forms/ModelListForm.tsx`,
`packages/cli/src/chat/tui/forms/PluginsListForm.tsx`), each with the
length of the rows its `list` maps one to one, which is the default.

Held back: the default calls `list` a second time per render, and the model
picker's `list` builds its rows' elements; four lines for that cost is not
clearly a gain.

## 3. Smaller, each under six lines

- `renderSettingsBanner`'s `className` and `variant`
  (`packages/texra/src/ui/wa/settingsBanner.ts`): one caller, one value
  each. The helper is in the UI kit, so whether it keeps the two knobs or
  moves into its one tab is a kit decision.
- `SIZE_CLASS` (`packages/texra/src/ui/wa/actionButtons.ts`) and
  `HEADING_TAGS` (`packages/texra/src/ui/wa/emptyState.ts`): each value is
  spelled from its key. Landed 2026-12-12: the size class is written from
  the size. `HEADING_TAGS` stays: a tag built from a string needs lit's
  `unsafeStatic`, and the table of `literal` tags is what avoids it.
- `UpdateCheckFetchResult.refreshed`
  (`packages/texra/src/utils/system/updateCheck.ts`): the desktop and npm
  producers (`packages/desktop/src/main/desktopUpdateChecker.ts`,
  `packages/cli/src/runtime/platform/updateChecker.ts`) set it to "a
  version came back", which its one reader has already tested; only the
  Homebrew path can say otherwise. A `stale` mark set by that path alone
  says the same, at an equal line count.
- `CliRuntimeHost` (`packages/cli/src/runtime/headless/cliPresentationHost.ts`):
  an interface with one implementation, used as that function's return
  type. Inferring it loses the members' comments.
- `FolderDialogOptions` (`packages/extension/src/frontend/ui/dialogs.ts`):
  an options type with one caller.
- A comment in `packages/cli/src/chat/tui/panes/InputBar.tsx` names a
  `foregroundOverlaySlice` that no code defines. Landed 2026-12-12: it
  names the chat-state signal.

## 4. Checked and refused

- `traceFrame`'s `cut = null` (`packages/trace-viewer/src/traceFrames.ts`)
  and `runResumeCommand`'s `fork = false`
  (`packages/cli/src/commands/resumeRun.ts`): a scan reported each default
  dead, with one production caller that always passes the argument. The
  suites call both without it, so removing the default only adds an
  argument there.
- A typed service for the app's plugins, in place of the two casts of a
  registry entry to `TexraPlugin`
  (`packages/texra/src/controllers/session/hostSnapshotSource.ts`,
  `packages/texra/src/controllers/settingsView/ToolDashboardData.ts`): it
  adds about as many lines as the casts cost.
- `DesktopShellState.sidebarCollapsed` and `sidebarWidth`
  (`packages/desktop/src/shared/desktopShellState.ts`) are stored per
  project although the sidebar belongs to the window: a behavior and stored
  state decision with no line to delete.

## Still open from earlier notes

`2026-12-10-data-shapes-left-open.md` items 1 to 4;
`2026-12-09-data-shapes-left-open.md` items 1 to 3;
`2026-12-07-data-shapes-left-open.md` items 1 and 4 (the `read_error`
promotion); `2026-12-06-data-shapes-left-open.md` items 1, 3 and 5;
`2026-12-05-data-shapes-left-open.md` items 2 and 3;
`2026-12-03-data-shapes-left-open.md` items 2 and 3;
`2026-11-30-data-structures-left-open.md` item 4;
`2026-11-29-data-shapes-left-open.md` items 4 and 5;
`2026-11-28-data-shapes-left-open.md` item 6;
`2026-11-25-data-shapes-left-open.md` item 3; `ToolFileAttachment`'s
`bytes` beside `digest` as one `content` union
(`2026-11-18-data-shapes-left-open.md`).
