# Logic in the wrong layer: what the 2026-12-07 audit left open

Date: 2026-12-07
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`ef400ae`. It ran no new sweep: the
[2026-12-06 note](2026-12-06-layer-audit-left-open.md) lists six open
items, and open work outranks new finds. It read each one again and took
the two that needed no decision.

The PR that adds this note lands two findings, one commit each.

- **A run's spend is read off its rows by one function** (item 1 of
  2026-12-06). `pricedUsage` left the store's projections for
  `packages/harness/src/shared/schemas/sessionEvent.ts`, beside the row
  union, and a run's end
  (`packages/harness/src/agent/storage/runOwnership.ts`) sums it over the
  activation's rows and its label. The run state no longer carries
  `usage`: its one reader was that end, which applied the run history
  twice (the rows before the activation, then the activation's with the
  sum zeroed) to isolate one number. `addUsage` and `NO_USAGE` are gone.
  Two readings change: a run whose history this build cannot apply still
  reports what its rows spent, where it reported none and logged a
  warning, and an agent run that ended before any priced row carries no
  `usage`, where it carried zeros.
- **The view's top-level and child runs have one reading** (item 6).
  `topRuns` and `childRuns`
  (`packages/harness/src/shared/session/sessionView.ts`) sit beside
  `requireRun`. Fourteen readers in the harness, the web run tabs and the
  terminal looked up `order` and `childIds` themselves and dropped,
  skipped or threw on a miss; the view's own update keeps every such id
  held and throws on one that is not, so a miss is a broken view
  everywhere.

## Open

Items 2 to 5 of the 2026-12-06 note stand as written. Read again this run:

1. **Item 3 (whether a run shows its model).** Clearing the model in the
   view for a script run would also clear what the web composer selects
   for a shown program run
   (`packages/texra/src/ui/progress/components/SessionComposer.ts` reads
   `run.model` and sends `run.model` requests), and a program's model is
   the one its `agent` children start on. Whether a program run has a
   model to show and switch is the decision; the per-surface tests follow
   from it.
2. **Item 4 (the script tool asked two ways, the bare `'run'` plugin
   id).** Still as written. Reserving the id is a rule of the plugin
   table's check; the three tests of "is the script tool offered" are in
   one file.

## Checked and left

- **Item 2 of 2026-12-03 (a pending request's run read off its payload)**
  is done: the terminal reads `PendingRequest.runId` in both places.
- **Item 5 of 2026-12-03 (`copyToClipboard`, `shortenCwd`)**: each still
  has one caller; nothing new.
- **`RunEnd.usage` required.** With the sum taken from rows it could
  always be present, but a process run would then report zero tokens
  where it reports none, in `executions` and the history query.
