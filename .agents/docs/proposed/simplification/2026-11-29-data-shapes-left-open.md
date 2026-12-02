# Data shapes the 2026-11-29 audit verified and did not land

Date: 2026-11-29
Status: proposed
Origin: the 2026-11-29 scheduled data-structure audit, read on `main` at
`1477ad3`. Its PR lists what landed. The findings below were checked against
their producers and readers and held back, each for the reason given, in the
order worth taking.

## 1. The `toolUse` log payload's last producer is one design-harness scene

Item 1 of `2026-11-23-data-shapes-left-open.md`, rechecked. The CLI's TUI
harness is gone, so the only writer of a `log` row with
`MESSAGE_TYPES.TOOL_USE` is `packages/desktop/design-harness/scenes/desktop.ts`
(two rows); `packages/desktop/design-harness/scenes/extension.ts` already
seeds its cards with `tool.start` and `tool.end`. No plugin in the repo logs
one, but `LogOptions` (`packages/harness/src/shared/schemas/logPayload.ts`)
still offers the pairing to any caller of `AgentTrace`.

Held back: it needs a decision on how a `log` row stops carrying the type.
The row's `messageType` (`packages/harness/src/shared/schemas/traceEvent.ts`)
is the same enum a tool row's base and a stream's `kind` use, so either the
stored `log` row's schema narrows (a stored row that holds `toolUse` then
fails its decode) or the payload table rejects the one key at run time.
Once decided: seed the scene with `tool.start` and `tool.end`, delete the
payload kind and its case in
`packages/harness/src/shared/session/transcriptLogRows.ts`, and make
`ToolRowModel.status` required.

Landed 2026-11-30: the stored row narrows, as the `fileList` message's
removal did. A `log` row's `messageType` is `LogMessageTypeSchema`
(`packages/harness/src/shared/schemas/log.ts`: every message type but
`toolUse`), so `LogOptions` no longer offers the pairing; `log` is at
version 3. The scene seeds `tool.start` and `tool.end`, and the
transcript's card (`ToolCallLog`) carries a required `status`; `ToolUseLog`,
what a plugin's `openToolCard` takes, keeps its optional one. Left:
`ToolRowModel.status` stays optional, since an open PR (#15325) rewrites
the lines of `toolRowModel.ts` that build it; requiring it then lets
`toolRowLook` always have a look and `statusOf` name its running case.
The same held for streams: a `stream.start`'s `kind` took any message type
where its one opener (`ModelInvoker`) opens only thinking and the answer,
so a text slot carried a row kind that could be absent. `kind` is
`StreamKindSchema` (`stream.start` v2), `AgentTrace.openStream` takes it,
and every text slot paints a streaming row.
Landed 2026-12-01: `ToolRowModel.status` is required, read off the card's
required `status`; `toolRowLook` always returns a look, so the web card's
and the terminal's guards for a call with no recorded status (the dim dot)
are gone, and `statusOf` (`scriptStage.ts`) names its running case.

## 2. `HostInteractions.dispose` reaches the session from no production host

`packages/harness/src/agent/runtime/HostInteractions.ts`: the one production
attach (`packages/harness/src/effect/requestAnswerer.ts`) builds its host
from a `SessionHost`, which is `Omit<HostInteractions, 'dispose'>`
(`packages/harness/src/effect/sessions.ts`), so the three `dispose?.()`
calls fire only for suites that call `attachInteractions` directly. The CLI
sets `dispose` on its TUI host
(`packages/cli/src/chat/tui/state/subscribeApprovals.ts`) and calls it
itself.

Proposed: drop the field and the `Omit`, and declare `dispose` on the CLI's
own host type. About 15 lines.

Held back: the type is exported from the package's main entry, and
`src/test-kernel/agent/runtime/SessionHandle.vitest.ts` uses the host's
dispose as its hook into a closing session.
Landed 2026-12-02, as item 1 of "Host ports" in
`2026-12-01-layers-left-open.md` records.

## 3. The Goal and Multi-Agent cards' `configNotes` never render

`packages/texra/src/tools/registry.ts` gives both cards a `setup` holding
only `configNotes`. The one reader
(`packages/texra/src/ui/settings/components/plugins/PluginCard.ts`,
`renderSetup`) returns before the notes when a card has no install action
that is not an extension, which an empty list satisfies.

Held back: either the notes are dead data (delete both `setup` blocks and
make `ToolPluginSetup.actions` required) or `renderSetup` hides text meant
to be shown. The owner decides which.

## 4. `desktop:showPdf` sends a title beside the URL that names the file

`packages/desktop/src/shared/desktopPdfMessages.ts`: `title` is the
basename of the path `pdfUrl` was built from, and it is the only use of
`openWorkbenchTab`'s `title` request field
(`packages/desktop/src/shared/desktopShellState.ts`), whose PDF default is
therefore unreachable.

Held back: deriving the title in the renderer needs the basename of a
decoded `file:` URL to equal `path.basename` of the original for UNC and
percent-encoded names, which was not run on Windows, and an E2E spec
asserts the tab text. About ten lines.

## 5. An agent CLI's effort never reads the saved reasoning level

Not a shape. `agentCliReasoning`
(`packages/texra/src/tools/agentCli/agentCliModel.ts`) took the whole
`ChooseReasoningOptions` and its comments promised "the user's saved
level", but neither caller passes `userEffort`. This audit narrowed the
parameter to the route's efforts and corrected the comments. Whether Claude
Code and Codex children should start at the saved level is open.

## 6. Checked and refused

- `ToolRowModelContext.interrupted`
  (`packages/harness/src/shared/transcript/toolRowModel.ts`): every source
  producer sets it, but one suite relies on the default, so requiring it
  changes four lines to save none.
- `ShellSidebarCallbacks.onRenameProject` and `.onCloseRename`
  (`packages/desktop/src/renderer/desktopShell.ts`): the design harness
  omits both; requiring them adds two no-op lines to remove two `?`.
- `InputField.placeholder` and `.secret`
  (`packages/texra/src/hosts/uiHosts.ts`): requiring `secret` adds a
  `false` at one producer for two coalesces; no line saved.
- `InitSummary.model` and `.outputFormat`
  (`packages/cli/src/commands/init.ts`) repeat two keys of `config` in the
  same record, but both are in the `--output-format json` output.
- `ToolPolicy` (`packages/harness/src/agent/runtime/run/AgentRun.ts`) is a
  one-field bag with one production producer, but about 28 fixtures write
  `toolPolicy: {}` and the type is on the plugin surface.
- `SettingsNumberRowOptions.revertOnEmpty` and `.onClear`
  (`packages/texra/src/ui/wa/settingsSection.ts`) are three cases in two
  optionals with three callers; a union adds as much as it removes.
- The result of `openWorkbenchTab`
  (`packages/desktop/src/shared/desktopShellState.ts`) always has an
  `activeTabId` its callers still test; narrowing it needs a second return
  type.

## Still open from earlier notes

`2026-11-28-data-shapes-left-open.md` items 1, 2, 4 and 6;
`2026-11-25-data-shapes-left-open.md` items 1 and 3 and the retry
decision's `'configured'` literal; `RunRows.grants`
(`2026-11-23-data-shapes-left-open.md`); `WorkbenchTab` as a union on
`kind` and `ExecResult.success` (`2026-11-20-data-shapes-left-open.md`);
`ToolFileAttachment`'s three payload fields
(`2026-11-18-data-shapes-left-open.md`).
