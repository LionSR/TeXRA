# Data shapes the 2026-11-30 audit verified and did not land

Date: 2026-11-30
Status: proposed
Origin: the 2026-11-30 scheduled data-structure audit, read on `main` at
`83a6f11`. Its PR lists what landed. The findings below were checked against
their producers and readers and held back, each for the reason given, in the
order worth taking.

## 1. Two plugin-surface fields have no production producer

- `ToolAvailabilityChecks.reprobeOnSecrets`
  (`packages/harness/src/tools/toolProbes.ts`): one suite sets it
  (`src/test-kernel/tools/ToolAvailabilityAppSignals.vitest.ts`) and no
  plugin does, so the set `packages/harness/src/tools/toolAvailability.ts`
  builds from it is empty and a changed credential re-probes nothing.
- `ProcessPluginLayer.drain` (`packages/harness/src/tools/toolTable.ts`): one
  suite sets it (`src/test-kernel/controllers/session/sessionEvents.vitest.ts`);
  the four listed plugins set `layer` alone, so the catalog's `drain`
  (`packages/harness/src/tools/liveTools.ts`) and its call at the session's
  close walk an empty list.

Held back: both are on the plugin surface, where a native plugin may set
them, and each is a decision. Either a credential-gated plugin should declare
`reprobeOnSecrets` (the missing producer is the bug) or the field and its
subscription go, about 40 lines; `drain` is a step of the shutdown protocol,
about 35 lines with its suite.

Landed 2026-12-07: both are gone. A native plugin may not declare a probe,
and the GitHub plugin that declared `reprobeOnSecrets` and drained its
poller was deleted, so neither had a producer. With `drain` gone a plugin's
`processLayer` is the layer itself, as its `sessionLayer` is.

## 2. `FactKind.fork` is a column with one production value

`packages/harness/src/tools/plugins.ts`: the one production fact kind
(`packages/harness/src/shared/schemas/plan.ts`) writes `'copy'`; `'drop'`
appears only in a codec fixture
(`packages/harness/test/controllers/session/rowCodec.vitest.ts`). The one
reader is the filter in `packages/harness/src/agent/runtime/forkRun.ts`.

Held back: whether a plugin's fact may be dropped at a fork is a design
decision on a plugin-surface type. Deleting it is about eight lines.

## 3. The error log payload's `model` has no producer

`ErrorContextSchema` (`packages/harness/src/shared/schemas/errors.ts`) is
`{ operation?, model? }`. Its one producer chain
(`packages/harness/src/agent/runtime/AgentRunLifecycle.ts` through
`logSdkError` in `packages/harness/src/agent/trace/traceLogs.ts` to
`buildErrorLogData` in
`packages/harness/src/common/errors/sdkError/providerErrorFormat.ts`) sets
`operation` alone, so `model` is read and never written in
`packages/harness/src/shared/transcript/projectTranscriptRow.ts` and
`ERROR_DETAIL_KEYS` (`packages/harness/src/shared/transcript/transcriptRow.ts`).

Proposed: `logSdkError(trace, message, err, operation)`, the field inlined
into `ErrorLogDataSchema`, and `model` dropped from the detail keys. About
15 lines in five files.

Held back: the payload is the stored `log` row's, decoded with
`onExcessProperty: 'error'`, so a row an earlier build wrote with `model`
would fail its decode; it needs the `log` row's version bumped with it.
`ErrorDetailKey` is exported from the transcript entry.

## 4. A setting write's `'ignored'` result guards a value no caller sends

`UpdateStateSettingMessageSchema.value`
(`packages/texra/src/shared/settingsView/settingsViewMessages.ts`) is
optional though the one producer
(`packages/texra/src/ui/settings/components/shared/stateSettingRows.ts`)
always sets it, and `applyStateSettingUpdate`
(`packages/texra/src/controllers/settingsView/stateSettingWrite.ts`) returns
`{ kind: 'ignored' }` for `undefined`, which two readers branch on.

Held back: the CLI's `/config` form
(`packages/cli/src/chat/tui/forms/CliConfigForm.tsx`) carries its value as
`unknown` through four layers, so the guard is the only thing that keeps an
`undefined` from decoding to a row's default and being written. Typing that
path first (the form's values are the row schemas' encoded types or `null`)
is the real change; then the result is two kinds and the guard goes.

Landed 2026-12-03: the message's `value` is required and the write takes a
`StateSettingValue` from each producer, the `/config` form included; the
result is applied or failed.

## 5. `DesktopWindows.reopen` has one outside caller that could call `focus`

`packages/desktop/src/main/desktopWindows.ts`: the `activate` handler in
`packages/desktop/src/main/index.ts` calls `reopen()` with no argument when
no window exists, where `focus()` does the same.

Held back: if Electron reports no windows before the `closed` event reaches
the state, `focus()` would show a destroyed window where `reopen()` does
nothing. Not proven unreachable, and not run on macOS.

## 6. The desktop editor's `FileState.disk` is read through a coalesce that would overwrite

`packages/desktop/src/renderer/editorPane.ts`: `disk` is written wherever
`model` is, and `save` reads `file.disk ?? null`, where `null` means
"overwrite whatever is on disk". The coalesce cannot run today.

Proposed: one optional `loaded?: { model; disk }` in place of the two
fields, about twelve sites.

Held back for size against one deleted coalesce; worth taking with the next
change to the pane's save path, since the fallback is the unsafe direction.
Landed 2026-12-01: `FileState.loaded` (`LoadedFile`, the model and its
`disk`) replaces the two fields, so a save sends `loaded.disk` with no
coalesce and the reload and save checks compare the one value.

## 7. Checked and refused

- `ScriptRequest.cpuBudgetMs`
  (`packages/harness/src/agent/codeSandbox/codeSandbox.ts`): no source
  caller sets it, but `packages/harness/test/agent/CodeSandbox.vitest.ts`
  sets 200 ms to reach the budget error without a 30-second loop.
- `WaIconOptions.title` (`packages/texra/src/ui/wa/webAwesomeIcons.ts`): set
  by `packages/texra/src/ui/wa/statusIcons.ts` and
  `packages/texra/src/ui/settings/components/profile/ModelSelectionList.ts`.
- `findCommand`'s `{ path }` option
  (`packages/texra/src/utils/system/binaryResolver.ts`): one caller sets it
  (`packages/texra/src/controllers/session/audio.ts`), but dropping it stops
  a configured `.pl` path from launching through `perl`.
- `AgentRuntimeEmitOptions`
  (`packages/harness/src/agent/runtime/runtimePresentationEvents.ts`): a
  one-field bag with one producer, but it and `Notices.emit` are public.
- `createEditorFileNotice().report(path | undefined, action)`
  (`packages/desktop/src/renderer/editorFileNotice.ts`): `path` is absent
  exactly for `'load'`, but two functions add as many lines as the two
  guards they remove.
- `RunTabs.topLevelOnly`
  (`packages/texra/src/ui/progress/components/RunTabs.ts`) is set only
  beside `activeOnly`, but its comments say the desktop rail sets it and the
  rail does not: either the comments are stale or the rail is missing the
  flag. The owner says which.
- `LaTeXTab.settings` and `.loaded`
  (`packages/texra/src/ui/settings/tabs/LaTeXTab.ts`) are one optional
  value in two props, but eleven readers would each need the narrowed
  value: about as many lines as it deletes.
- `SlashCommand.echo` (`packages/cli/src/chat/tui/commands/slashRegistry.ts`):
  `'never'` and absent read the same, but every command states it and the
  comments beside the nine `'never'` lines say why.

## Still open from earlier notes

`2026-11-29-data-shapes-left-open.md` items 1 to 5;
`2026-11-28-data-shapes-left-open.md` items 1, 2 and 6 (item 4, the plan
usage union, landed in #15328, with the retry decision's `'configured'`
literal); `2026-11-25-data-shapes-left-open.md` items 1 and 3;
`RunRows.grants` (`2026-11-23-data-shapes-left-open.md`); `WorkbenchTab` as
a union on `kind` and `ExecResult.success`
(`2026-11-20-data-shapes-left-open.md`); `ToolFileAttachment`'s three
payload fields (`2026-11-18-data-shapes-left-open.md`). #15327 landed the
`toolUse` log payload (11-29 item 1) and the JSON-RPC options (11-28
item 1).
