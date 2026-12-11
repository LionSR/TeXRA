# The terminal UI after the 2026-12-11 sweep: what is left open

Date: 2026-12-11
Status: proposed
Origin: the Friday terminal sweep (`packages/cli/src/tui`,
`packages/cli/src/chat/tui`, the headless `texra run` output, the CLI flags,
help text and exit codes). It read the open entries of
`2026-12-08-terminal-left-open.md`, `2026-12-04-terminal-left-open.md` and
`2026-12-02-one-interaction-left-open.md`, the CLI code merged since
2026-12-08 (#15445, #15446, #15447, #15451, #15452), and scanned
`packages/cli/src` for each problem the sweep looks for:

- a glyph outside `packages/cli/src/tui/ui/`: none (a scan for every non-ASCII
  character in code found only the terminal title's braille frames and the
  masked-input bullet, both below);
- a colour or border outside the kit: every `COLOR_*` reader is a request
  card's frame, an accent the palette documents, or the kit's own panels;
  every status colour reads `TONE_PAINT`;
- wording beside `@ui/copy`: a scan for every copy string of twelve
  characters or more restated in `packages/cli/src` found only comments,
  and a scan for one sentence written in two hosts found none outside one
  file or one host;
- hand-written separators: every `·` and `—` in the terminal is
  `joinFacts`, `FACT_SEPARATOR` or `DETAIL_SEPARATOR`, except `/help`'s
  key list, which is Markdown;
- dead exports: every export under `packages/cli/src` has a reader;
- help text against the flags: the root and plugin examples, the
  `texra run` flags and their help, and every flag the CLI guide
  (`docs/guide/texra-cli.md`) names exist and say what the code does.

The PR that adds this note declares the task `id` argument once
(`taskIdArgument`, `packages/cli/src/commands/_helpers/cliCommand.ts`):
`texra tasks attach|send|stop`, `texra history show|delete` and `texra
resume` each wrote it, and `history` said "Task ID" where the others say
"Task id".

## Open

Every open entry of the 2026-12-08, 2026-12-04 and 2026-12-02 notes still
changes what a card or a prompt shows, so each still needs its decision
first; none landed here.

1. **Two task-id resolvers.** `taskNamed` (`packages/cli/src/commands/tasks.ts`)
   reads an id among the service's tasks and `resolveTaskId`
   (`packages/cli/src/runtime/history.ts`) among this project's runs; both
   read `taskIdsNamed` and `ambiguousTaskId`, and differ in what an
   unmatched id is (not found, against "stands as given when it reads as an
   id"). `runtime/history.ts` is held by open PR #15425; whether the two
   answers for an unknown id should be one is a wording decision as well.

## Checked and left

- **The terminal title's spinner frames** (`TITLE_FRAMES`,
  `packages/cli/src/chat/tui/terminalTitle.ts`) sit beside the kit's
  `LOADING_FRAMES` rather than in it: the file says why the title spins
  braille dots, and it has one reader.
- **The masked-input bullet** (`maskDisplayValue`,
  `packages/cli/src/chat/tui/input/textInputEditing.ts`) is the same
  character as `LIST_BULLET` but a different role, a secret's mask; one
  reader.
- **The tool edit card's facts line written in both branches**
  (`ToolEditRequest.tsx`): the preview branch adds the hunk count, so a
  shared helper takes the count as an option for two sites. Entry 3 of the
  2026-12-08 note decides that line's wording first.
- **The slash palette's hand-drawn rows** (`SlashPalette.tsx`) beside
  `Select`: Tab completes and Enter runs, and the palette yields ↑/↓ to the
  input's history when it has one match; `Select` has neither verb.
- **`texra models show|enable|disable` each describe their `id`** in their
  own words: each names the list its ids come from (`list`, `list --all`,
  `enabled`), which differ.
- **`texra install-github-action` prints text whatever
  `--output-format` says**: a guided workflow with no result record; a JSON
  shape for it would be new contract.
- `texra doctor`'s PASS/WARN/FAIL colours (`runtime/doctor.ts`) are held by
  open PR #15425.
