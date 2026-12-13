# Data shapes the 2026-12-09 audit verified and did not land

Date: 2026-12-09
Status: proposed
Origin: the 2026-12-09 scheduled data-structure audit, read on `main` at
`3e89e2a`. Its PR lists what landed, one of them an open item of
`2026-12-07-data-shapes-left-open.md` (item 4, the two "Set API key"
spellings in `host.request`). Three read-only scans
covered the harness and llm, the app, and the four hosts; they returned
sixteen candidates, of which twelve landed and the rest are below. Each
was checked against its producers and readers and held back for the
reason given.

## 1. The desktop editor pane is two things, each holding the other's state

`packages/desktop/src/renderer/editorPane.ts`: `createEditorPane` builds a
tree (`TreeState`: `expanded`, `folders`, `openPath`, `dirty`) and an
editor (`files`, a `FileState` per path with its `viewState`) in one
object. The workbench (`packages/desktop/src/renderer/projectWorkbench.ts`)
builds one pane for the file tree and mounts only its tree, and one pane
per editor tab and mounts only its editor. So:

- the mounted tree's `openPath` and `dirty` are never written (no `open()`
  runs on that instance), and its row highlight and unsaved dot never show;
- each editor tab renders a tree no one mounts, and `refreshFiles` re-lists
  the project's top folder once per open tab;
- each editor's `files` map and `viewState` save and restore serve a switch
  between files that a one-file tab never makes.

Proposed: `createFileTree` (expanded folders, directory loading; the open
path and dirty set from the workbench, which holds both) and
`createFileEditor(path)` (one loaded file, its lane), about 40 to 60 lines
removed.

Held back: a refactor of the renderer's largest pane, and it fixes a
visible bug (the tree's selection and dot) whose wanted behavior the owner
decides: wire them to the workbench or delete them. New evidence against
the refusal in `2026-11-25-ad-hoc-implementation-scan.md`, which called the
pane cohesive over one model: each instance uses half of it.

Landed 2026-12-13: `createFileTree`
(`packages/desktop/src/renderer/fileTree.ts`) and a one-file
`createEditorPane`. The tree's open path and unsaved set, which nothing
wrote, are deleted and not wired; whether the tree marks the open file is in
`2026-12-13-data-shapes-left-open.md` item 1.

## 2. `AssemblyOptions.provider` restates the protocol

`packages/llm/src/api/assembleTurn.ts`: each codec passes a fixed label per
protocol ('Anthropic', 'Google', 'The model'), and passes the same label by
hand to `parseInboundToolArguments` and `decodeStreamEvent`
(`packages/llm/src/api/anthropicMessages.ts`,
`packages/llm/src/api/googleInteractions.ts`,
`packages/llm/src/api/openaiResponsesCodec.ts`). A label table keyed by
`origin.protocol` would give it one source.

Not taken: an equal line count, and the Responses protocol serves several
vendors under one generic label, so the table states nothing new.

## 3. `TextInputDisplayRow.breakKind` has a value no reader tells apart

`packages/cli/src/chat/tui/input/textInputDisplay.ts`: `'soft' | 'hard' |
'end'`, of which the three readers in the same file test `'soft'` alone. A
`soft: boolean` says the same. Not taken: no line comes out; take it with
other work in that file.

## 4. Checked and refused

- `HostSnapshot.setup.ready` (`2026-12-07-data-shapes-left-open.md`
  item 4): the welcome page reads it
  (`packages/texra/src/ui/progress/components/WelcomePage.ts`, its Models
  band), so it is not a field only its producer reads. Closed.
- `LeanServerInfo.errorMessage` (the same item): renaming it to `message`
  removes no line, and spreading the server's end would carry its `cause`
  into the listing. Closed.
- `DesktopWindowLifecycleWiring`
  (`packages/desktop/src/main/desktopWindowLifecycle.ts`): a five-member
  port with one producer; inlining it saves about ten lines and loses the
  module that names what the window's lifecycle listens to, beside the
  tested before-quit wiring.

## Still open from earlier notes

`2026-12-07-data-shapes-left-open.md` items 1 and 4 (`LeanServerInfo` and
`setup.ready` closed above; the `read_error` promotion stays);
`2026-12-06-data-shapes-left-open.md` items 1, 3 and 5;
`2026-12-05-data-shapes-left-open.md` items 2 and 3;
`2026-12-03-data-shapes-left-open.md` items 1 to 3;
`2026-11-30-data-structures-left-open.md` item 4;
`2026-11-29-data-shapes-left-open.md` items 4 and 5;
`2026-11-28-data-shapes-left-open.md` item 6;
`2026-11-25-data-shapes-left-open.md` item 3; `ExecResult.success`;
`ToolFileAttachment`'s `bytes` beside `digest` as one `content` union
(`2026-11-18-data-shapes-left-open.md`).
