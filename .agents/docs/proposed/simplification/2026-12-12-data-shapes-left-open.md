# Data shapes the 2026-12-12 audit verified and did not land

Date: 2026-12-12
Status: proposed
Origin: the 2026-12-12 scheduled data-structure audit, read on `main` at
`593d44f`. Its PR lists what landed, one of them an open item of
`2026-12-10-data-shapes-left-open.md` (item 3, the missing LaTeX tools as
groups). Three read-only scans covered the harness and llm, the app, and the
four hosts; they returned about thirty candidates, of which twenty landed
and the rest are below. Each was checked against its producers and readers
and held back for the reason given. All three scans reported their scope
close to exhausted: the largest remaining find was under thirty lines.

## 1. `RetryTransientFetchOptions.retries` is 2 at every producer

`packages/harness/src/tools/timeouts.ts`: the three producers
(`packages/harness/src/tools/web/WebFetchTool.ts`,
`packages/harness/src/tools/web/WebSearchTool.ts`,
`packages/texra/src/tools/lean/LoogleTool.ts`) each pass 2 through a
constant of their own. A constant beside `retryTransientFetch` deletes the
field and the three constants, about eight lines.

Held back: the type is on the plugin surface
(`packages/harness/src/tools/pluginSurface.ts`), where a plugin's own tool
may want another count, and one suite passes 1 to keep its run short.

## 2. `readFileContent` takes two display paths

`packages/harness/src/tools/ExecutionsTool.ts`: `directoryErrorPath` and
`resultPath`. One caller passes the same value twice; the other passes the
path as the model wrote it for the error and the resolved one for the
result. One `displayPath` deletes a field and half the comment.

Held back: the error text the model reads changes for a workspace file
whose written path differs from the resolved one.

## 3. `CliPlatformServices` copies four stores off its own `roots`

`packages/cli/src/runtime/platform/initPlatform.ts`: `config`,
`workspaceState`, `repoState` and `globalState` are copied from `roots`,
which is on the same record and is itself a `SettingsStores`. No site reads
the four fields; about twenty sites pass the services where the stores are
wanted and would pass `services.roots`.

Not taken: five lines for twenty edited call sites.

Landed 2026-12-13: `CliPlatformServices` carries the stores once, as
`roots`; the eighteen sites pass `services.roots`, and
`checkModelConnection` takes the stores as `followModelConnection` does.

## 4. `processFacts` passes through five holders

`packages/cli/src/chat/tui/panes/staticTranscriptRing.ts`: the chat's
`cwd` and `version` go from `chatScrollback` into every `advanceScrollback`
input and onto the header item, and
`packages/cli/src/chat/tui/panes/StaticConversationTranscript.tsx` supplies
them and reads them back off the item. The component could read them from
the scrollback it holds, about eight lines.

Held back: the header's byte estimate counts the two strings, and the shape
is the one `2026-12-07-data-shapes-left-open.md` item 2 landed four days
ago in place of the session meta.

## 5. Smaller, each under five lines

- `chatgptReplyUsage`'s `fields` record
  (`packages/llm/src/providers/planUsage.ts`): four headers are put into a
  record and picked back out by key.
- `SkillSource.label` (`packages/harness/src/skills/skillSources.ts`)
  equals `scope` at five of seven producers; a default adds a `??` at three
  readers.
- `GenericDiagnosticSchema`
  (`packages/texra/src/tools/diagnosticFormatting.ts`) declares `character`
  and `range.end`, of which the formatter reads the start line alone. It is
  the window call's answer shape, so the protocol digest moves. Resolved
  by having the window return the requested report. A count sends only
  the severity summary and a list sends only the displayed text.
- `LATEX_TOOLS`' `core: true` beside `DEPENDENCY_USE`
  (`packages/texra/src/shared/constants/latexToolchain.ts`): part of
  `2026-12-09-one-interaction-left-open.md` item 4, not a separate change.
- `buildEditorDirectoryEntries`
  (`packages/desktop/src/renderer/editorTree.ts`) gives each directory a
  `children: []` the explorer never reads: part of the editor pane split
  (`2026-12-09-data-shapes-left-open.md` item 1). Landed 2026-12-13 with
  that split: a listing's row carries no children.

## 6. Checked and refused

- `PROTOCOL.shapes` (`packages/texra/src/controllers/server/protocol.ts`):
  only a suite reads it, and that suite is the stability pin for
  `service.hello` and `service.stop`.
- `SlashFormProps.onPersist` with `echoOnPersist`
  (`packages/cli/src/chat/tui/commands/slashRegistry.ts`): the flag picks
  between an echo on persist and an echo on failure, so one nullable does
  not say it.
- `AttachedTaskActions` (`packages/cli/src/chat/tui/state/attachedTask.ts`):
  a one-member interface with one producer, but it is the structural
  parameter `readToolEditPreview` takes.
- `RunView.thinkingActive` and `compactingActive`, `ToolEnv.workingDirectory`
  beside `cwd`, `RunProcessOptions.maxChars` and `drainGrace`: each is read
  or differs from its default.

## Still open from earlier notes

`2026-12-11-data-shapes-left-open.md` items 1 to 3;
`2026-12-10-data-shapes-left-open.md` items 1, 2 and 4;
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
