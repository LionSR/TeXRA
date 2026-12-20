# Hand-written code a package covers: open items

Date: 2026-11-23
Status: proposed

Origin: the scheduled audit for hand-written code that an installed package,
a Node built-in or Effect would replace. Every finding outside the terminal
and the UI is settled: implemented, refused in
`.agents/docs/refuted-candidates.json`, or listed in
`.agents/docs/proposed/simplification/owner-decisions.md`. What is left
belongs to the UI and CLI work, each item needing a run in a real terminal,
a Mac or the desktop editor. The full record is
`83e3e1e3:.agents/docs/proposed/simplification/2026-11-23-hand-written-code-a-package-covers-left-open.md`.

## Open

1. **Job-control suspend re-implements Ink's `suspendTerminal`**
   (`packages/cli/src/tui/terminalCleanup.ts`: `suspend` and `resume` with
   `KITTY_PUSH_DISAMBIGUATE` and `REARM_INPUT_MODES`, and the kitty flags
   `packages/cli/src/chat/tui/runChatTui.tsx` passes). Ink 8 pops and
   re-pushes the kitty flags, toggles raw mode and bracketed paste, and
   redraws; Ctrl-Z could stop the process from its callback and resolve on
   `SIGCONT`. `release` stays (the `exit` hook is synchronous). Ink also
   erases its frame on suspend, so this needs Ctrl-Z and `fg` tried in more
   than one terminal emulator.
2. **zsh completes nothing for a command after a global flag**
   (`packages/cli/src/commands/completion/completionZsh.ts`): the command
   scan stops at the first word that is not a command name, so
   `texra --cwd /x models show <TAB>` falls to the root's arguments, where
   bash skips flags and their values; the repeatable flags (`--source`,
   `--input`, `--context`) carry no `*`. Needs a zsh run before it is
   written.
3. **Three faults that need a Mac or the desktop editor to confirm.**
   Cmd+Option+E may report `Dead` on the US layout, which `latinKey`
   (`packages/texra/src/ui/wa/keyActivation.ts`) passes through and the
   desktop shortcut registry drops; the Monaco BibTeX and LaTeX grammars
   (`packages/texra/src/ui/monaco/monacoLoader.ts`) read `%` inside a URL
   as a comment; a `\criticize` call spanning lines is underlined on its
   first line only (`packages/extension/src/frontend/latex/inlineCriticism.ts`).
4. **The caret of a scrolled one-row prompt sits one character late**
   (`textInputDisplayWindow`, `packages/cli/src/chat/tui/input/textInputDisplay.ts`):
   the leading ellipsis takes the first visible character's place. Wrapping
   rows after the first one column narrower fixes it and moves where every
   long prompt wraps.
5. **Ctrl+Alt shortcuts do not answer under AltGr** (German, Polish
   Windows layouts): `ctrl+alt+e` reports `€` and `ctrl+alt+m` reports `µ`,
   so Run Task and New Task (`packages/texra/src/shared/commands/catalog.ts`)
   do not answer. Matching by physical key takes the characters from someone
   typing them; the alternative is other chords for the two commands.
