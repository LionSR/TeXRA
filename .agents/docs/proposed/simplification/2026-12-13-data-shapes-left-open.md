# Data shapes the 2026-12-13 audit verified and did not land

Date: 2026-12-13
Status: proposed
Origin: the 2026-12-13 scheduled data-structure audit, read on `main` at
`2c47ab7`. Its PR lists what landed, two of them open items of earlier notes
(`2026-12-09-data-shapes-left-open.md` item 1, the desktop editor pane, and
the `children: []` entry of `2026-12-12-data-shapes-left-open.md` item 5).
Three read-only scans covered the harness and llm, the app, and the four
hosts; they returned seventeen candidates, of which eight landed and the rest
are below. Each was checked against its producers and readers and held back
for the reason given. All three scans again reported their scope close to
exhausted.

## 1. The file tree marks neither the open file nor an unsaved one

`packages/desktop/src/renderer/fileTree.ts`: before the split the tree's
state declared an open path and an unsaved set that no code wrote, so the
row highlight and the unsaved dot never showed. This audit deleted both
instead of wiring them.

Held back: which file is "the open one" is not a fact the workbench holds
as one value. Each dock group has its own active tab, and the files panel
itself becomes the dock's active panel when a row is clicked. The unsaved
dot is well defined (the workbench hears `onDirtyChange` per path) and
already shows on the tab; a second mark in the tree is a product choice.

## 2. Error fields that restate the message and that no code reads

`packages/harness/src/shared/config/settings.ts`: `key` on
`ConfigWriteFailed`, `StateReadFailed`, `StateWriteFailed` and
`StateValueInvalid`, and `target` on `ConfigWriteFailed`. Twelve producers;
the one reader copies one error's `key` into another's
(`packages/harness/src/shared/state/disabledTools.ts`). Three producers in
`packages/texra/src/controllers/server/serviceSession.ts` and
`packages/texra/src/model/setupCredentialAccess.ts` pass a comma-joined list
or a provider id, because the field is required. The same holds for
`SecretsFailed.operation` and `key`
(`packages/llm/src/providers/credentials.ts`), `SessionOptionsConflict.storage`
(`packages/harness/src/shared/session/database.ts`) and `ToolsRefused.tools`
(`packages/harness/src/effect/errors.ts`). About 35 lines in 14 files.

Held back: every one is on a public entry (the plugin surface, the harness
and llm indexes), and `flattenError`
(`packages/harness/src/logger/formatLogData.ts`) writes an error's own
fields into log data, so "no code reads it" is not "nothing shows it". At
four producers the message does not carry the key. `ToolsRefused` is also
in the service's `TaskStartFailed` union. The precedent is
`SecretsFailed.reason`
(`2026-11-03-storage-errors-and-stop-paths.md`); the owner says whether the
log keeps the structured field.

## 3. `Unavailable.runId` has seventeen producers and no reader

`packages/harness/src/shared/session/runtimeRequest.ts`: readers take
`reason` alone (`packages/texra/src/ui/copy/requestErrors.ts`).

Held back: the run id is not in the message, so a logged `Unavailable`
would stop naming its run; the error is in `RequestErrorSchema`, which the
window-to-service transport encodes, and on the schemas entry.

## 4. `ToolPathResolution.relative` has no reader

`packages/harness/src/tools/pathResolution.ts`: every consumer reads
`absolute`, `fsPath` or `display`. Three lines.

Held back: the type is on the plugin surface
(`packages/harness/src/tools/pluginSurface.ts`), where an installed
plugin's native code may read it.

## 5. `DesktopProjectRegistry.activate` and `close` take a root from callers that hold the project

`packages/desktop/src/main/desktopProjects.ts`: six callers unwrap a
`DesktopProject` to `roots.workspace` and the registry finds it again.

Not taken: the lookup runs inside the selection lane, where it also drops a
project that closed while the caller waited; passing the project needs an
`includes` test in its place, for about eight lines.

## 6. Smaller, or not clearly simpler

- `buildToolUseDetails`
  (`packages/texra/src/ui/progress/formatters/logFormatters/toolFormatters/toolCard.ts`):
  the web-search row passes none of its ten options. Inlining it writes the
  card's two class names in two files.
- `renderRevealButton`'s `kind`
  (`packages/texra/src/ui/progress/components/StageList.ts`) is `'timeline'`
  when its scope is; derivable only if no stage id can be that string.
- `ViewParts` (`packages/extension/src/progressView/ProgressViewProvider.ts`),
  recorded in `2026-12-10-data-shapes-left-open.md` item 4: still a style
  choice.
- `FROM_LSP_SEVERITY`
  (`packages/texra/src/tools/lean/direct/leanServer.ts`) is spelled from its
  key; the typed result needs a cast or a `decodeTo`, so no line comes out.
- `OverleafTokenSpec.tokenValidator`
  (`packages/texra/src/latex/overleafProject.ts`): one producer, one value;
  part of `2026-12-07-unread-fields-left-open.md` item 3.
- The chat's three context records
  (`packages/cli/src/chat/tui/commands/handlers/slashContext.ts` and the two
  controllers' init records) share seven members. One record would make
  three suites build all of it.

## 7. Checked and refused

- `TurnResult.returnedModel`
  (`2026-12-10-data-shapes-left-open.md` item 1): new evidence, not a new
  ruling. The field has machinery of its own in llm (the carry across polls
  in `packages/llm/src/api/googleInteractions.ts`, `Learned.model` in
  `packages/llm/src/api/background.ts`), about forty lines; removing it also
  removes the check that a response did not change its model name.
- `service.hello`'s `protocol` payload
  (`packages/texra/src/controllers/server/service.ts`): unread by the
  handler, but its shape is the pinned stability contract.
- `RunHistoryRefused.runId`, `RunHistoryInconsistent.commit`,
  `HostPresentationFailed.event`, `JsonRpcRequestError.method`: no code
  reader, but each is diagnostic and absent from its message.
- `CliHistoryEntry.inputBasename`, `DesktopLogLine.fiberId`: unread in the
  repo, and part of a documented output.

## Still open from earlier notes

`2026-12-12-data-shapes-left-open.md` items 1, 2 and 4 (item 3 is in the
2026-12-13 upkeep PR); `2026-12-11-data-shapes-left-open.md` items 1 to 3;
`2026-12-10-data-shapes-left-open.md` items 1, 2 and 4;
`2026-12-09-data-shapes-left-open.md` items 2 and 3;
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
