---
name: texra-cli
description: Terminal-UI and CLI-design discipline for the `texra` terminal client (packages/cli/). Use when changing the Ink TUI, the transcript/live-region rendering, terminal capability negotiation, headless `texra run` / `--print` output, or CLI flags, help text, and exit codes.
---

# TeXRA CLI and terminal UI

An Ink TUI (`packages/cli/src/chat/tui/`) and headless `texra run` / `--print`. Most
rules here came from bugs that show only on a real terminal, never in a test run.
Where one says not to go back to something, that something shipped and broke.

## Rendering

The TUI never takes the alternate screen: the terminal already scrolls, searches and
selects finished history.

- **Finished rows print once, to native scrollback**, through Ink `<Static>`
  (`panes/StaticConversationTranscript.tsx`), keyed by each row's own stable id. One
  `Scrollback` record (`panes/staticTranscriptRing.ts`) prints them in order and
  takes a new `origin` for anything that is not an append. `ChatScrollback.restart`
  is the one way to ask for a reprint.
- **The live region holds only what is in flight**: the streaming tail, spinners,
  panels, the input and the active request. Never leave a finished row there. Every
  foreground surface has a row budget (`BOTTOM_PANEL_MAX_ROWS` in
  `panes/ConversationRegion.tsx`), so the input stays on screen.
- **One conversation owns scrollback at a time**, the root's or a focused child's.
  They never share append-only state. Switching clears the scrollback, drops the
  cached output and repaints from a known origin.
- **A width change repaints everything**, debounced, in `patches/ink@8.0.0.patch`.
  Do not go back to erasing by line count: the terminal owns the reflow and cannot be
  observed, so a count either leaves residue or eats the header. Take the width from
  `useWindowSize()` on each render and cache no wrapped text.
- **`TranscriptReader`** (`panes/ReaderPane.tsx`, Ctrl-T) is drawn in the live region
  too, inside the row budget.

## Components and the terminal

- **Renderers are props in, JSX out** (`AGENTS.md` "UI anti-patterns"). Expansion and
  focus live in `state/cliState.ts`, not in a component.
- **Every transcript row sits in `EntryErrorBoundary`**, so a malformed one goes blank
  instead of taking the session down.
- **A script's call is one line** in the conversation; Ctrl-O lists the calls, Ctrl-T
  shows the source and every card.
- **Ask before using a terminal feature**: `state/terminalCapabilities.ts` queries for
  Kitty keys, OSC color and notifications. Bracketed paste is unconditional on
  purpose. Hyperlinks have no query, so `runtime/terminal/hyperlinks.ts` reads the
  environment and `FORCE_HYPERLINK`. Keep Ink's filter for incoming OSC sequences,
  and link only a complete address visible on one line (`tui/ui/LinkedText.tsx`).
- **Restore the terminal synchronously on every exit path**, before any async drain:
  `acquireTuiTerminal` (`tui/terminalCleanup.ts`), released by
  `sessionExitController.ts` and an `exit` hook. A new mode toggle goes through it.
- **No images, PDFs or figures in cells.** Hand them to the desktop app or the system.

## Headless output

`texra run`, `--print` and `--output-format json|ndjson` stay byte-identical: no Ink,
color or spinner reaches a pipe. `texra-ai/texra-action` reads the `json` result, so
renaming a field breaks reviews there with no error. Change both.

## Commands

Follow [clig.dev](https://clig.dev). Parsing, help and suggestions are `effect/cli`;
a command is a `cliCommand` (`commands/_helpers/cliCommand.ts`), and color is
`styleText`. Global flags are `GlobalFlag.Setting`s on the root; a flag only some
commands take is a local flag they spread in. A handler builds its context in the
parse and leaves its launch, or an exit code, in `CliSelection`; the launch runs at
the Promise edge.

To try a change, `npm run texra-local:build` builds the CLI and links `texra-local`
in `~/.local/bin` to this checkout ([details](../../../docs/dev/texra-cli-checkout.md)).
