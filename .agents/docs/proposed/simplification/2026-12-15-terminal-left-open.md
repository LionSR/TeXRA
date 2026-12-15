# The terminal and web UI after the 2026-12-15 sweep: what still needs the owner

Date: 2026-12-15
Status: proposed

Origin: the Tuesday UI and CLI sweep. Earlier runs (2026-12-04 to
2026-12-14) recorded the area's open entries as wording or design calls;
this run decided them. Each decision is its own commit, and its entry in
the note that held it says "Landed 2026-12-15". The PR that adds this note
decides:

- one compact height for every request card (`isCompactConfirmCard`,
  `packages/cli/src/chat/tui/modals/ConfirmCardState.ts`);
- the tool edit card's facts line without `source: <tool>`;
- "Failed" for a failed tool call with no error text, where the terminal
  wrote `(error)`;
- an elided error row keeping its details behind the reader, in place of
  the terminal-only 5xx sentence;
- the dispatch card's running count and waiting state as a run row says
  them, with no hand-written badge;
- a closed disclosure chevron mirroring in RTL;
- the missing-tool banner listing its uses as the host gives them;
- one line height for reading text (`--line-height-reading`);
- the three one-reader scroll caps as literals;
- a restored PDF tab's URL read with the schema a posted one is.

## Open

Each item below needs the owner: it changes what a control does, what a
command prints for a script, a public schema, or a file an open PR holds.

1. **Three decisions waiting on open PR #15554**, which changes
   `packages/cli/src/chat/tui/modals/AgentProposal.tsx` and
   `packages/cli/src/runtime/approval/approvalSummaries.ts`. Each was
   made and written this run, then held back when #15554 opened on those
   files:
   - one frame colour for every terminal request card, the
     waiting-on-you tone through `TONE_PAINT`, so `ConfirmCard` takes no
     colour and `COLOR_INFO` goes (entry 1 of
     `2026-12-02-one-interaction-left-open.md`);
   - the headless prompts opening as the cards do: a question's `header`
     on its own line above it, and a script's request under
     `proposalAsk` without "Script agent request:" (entry 1 of
     `2026-12-08-terminal-left-open.md`, entry 3 of the 2026-12-02 note);
   - a script request's grant line in the body colour, as the web lede
     reads it, with the metadata line's `warning` tone gone (entry 3 of
     `2026-12-09-one-interaction-left-open.md`).
     The proposal card's body also goes compact once the file is free:
     `ConfirmCard` already hands it `compact`, and its text should then draw
     no margins or scroll hints, as the other cards' do. Its metadata block's
     blank row (`METADATA_MARGIN_ROWS`, counted by `metadataLinesRows`)
     should move with it, which wants an Ink render at the short heights.
2. **The dispatch card's outcome words.** Decided, not landed: a count of
   failed runs says "failed", so the run status table's word for a failed
   run should be "Failed", not "Error" (`RUN_STATUS`,
   `packages/texra/src/ui/copy/runStatus.ts`), after which
   `dispatchSummary` (`copy/nestedRuns.ts`) reads the table's words for
   all three outcomes. `runStatus.ts` is held by open PR #15549, and
   `packages/cli/scripts/validate-run.mjs` pins the table's completed and
   stopped words against the real headless run, so the rename lands after
   that PR, with the validator read beside it (entry 2 of
   `2026-12-14-ui-kit-bypasses-left-open.md`).
3. **Two task-id resolvers** (entry 1 of `2026-12-11-terminal-left-open.md`).
   `packages/cli/src/commands/tasks.ts` is held by open PR #15549.
4. **What a skip skips** (entry 2 of `2026-12-08-terminal-left-open.md`).
   Esc in the card skips the whole request; a blank answer at the headless
   prompt skips one question. Making them one either takes away the
   headless way to answer the later questions or adds a key to the card,
   a control the owner decides.
5. **The status bar's request nouns** (entry 2 of
   `2026-12-09-one-interaction-left-open.md`). The bar counts requests, the
   rail runs; the rail's words would change what the bar counts.
6. **A listed run's time as a string** (entry 5 of
   `2026-12-13-render-repairs-left-open.md`, entry 1 of
   `2026-12-12-one-interaction-left-open.md`). Carrying the number changes
   `AgentRunListingEntrySchema`, a public SDK schema, and the
   `texra history list` JSON.
7. **The scroll-hint row under an open rejection note** (entry 2 of
   `2026-12-04-terminal-left-open.md`). Giving the row back needs a text
   body to know it scrolls before it counts its lines, a layout change in
   `ScrollableModalText`, not a wording call.
8. **Which predicate folds a turn** (entry 2 of
   `2026-12-02-one-interaction-left-open.md`). `position === 'running'` and
   `isWorking` differ for an interrupted run and a run another process
   holds; which one the open turn follows is a behaviour decision.
9. **What a LaTeX tool is for, in three tables** (entry 4 of
   `2026-12-09-one-interaction-left-open.md`). The settings cards describe a
   dependency (the compiler covers `pdflatex` and `latexmk`), `texra
   doctor` a tool and the banner a requirement; one description per
   dependency changes what two surfaces say and needs the unit decided
   first.
10. **A settings disclosure on the kit's button** (entry 1 of
    `2026-12-10-ui-kit-bypasses-left-open.md`). The disclosure is a
    full-width row with a provider name, counts and a status beside it;
    `renderLabeledActionButton({ expanded })` is a labelled button. Moving
    it restyles the row, with no models scene in the design harness to
    compare it in.
11. **The LaTeX recommended setting's and the subscription's rows**
    (entry 4 of `2026-12-14-ui-kit-bypasses-left-open.md`): their text
    columns hold more than a label and a help, which moves their type.
12. **Fixed sizes that equal a token only at its fallback** (entry 2 of
    `2026-12-07-ui-sweep-left-open.md`): reading the token moves the box on
    at least one host, a per-site design call.

## Checked and left

- **The run row's 30-second tick** (entry 3 of the 2026-12-12 note): the
  row already says "now" under a minute; decided no change there.
- **The pasted text chip's "+1 lines"** (entry 5 of the 2026-12-09 note) was
  already singular.
- **The run-in-terminal hint worded two ways** (entry 5 of
  `2026-12-14-ui-kit-bypasses-left-open.md`) is taken by open PR #15552,
  which reached the same answer: the LaTeX page's button shows the bare
  command as a `wa-tooltip`.
- **The retry card's guidance line** (entry 3 of the 2026-12-04 note): the
  card is gone (#15534).
