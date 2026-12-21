# Data structures the Monday sweep verified and did not land: open items

Date: 2026-12-14
Status: proposed
Origin: the Monday data-structures sweep, which scans for unions switched
on in many files, flag bags that are unions, parallel collections, and
columns constant or derivable across their rows. Each finding names a fact
a type or one owner should state, decided once. This note covers the sweeps
of 2026-11-30 and 2026-12-14 and replaces their two notes, whose text is in
git history. Every item was checked against `main` at `825b3ab`.

## Open

1. **`RunView` states a run's lifecycle in five fields.** `RunViewSchema`
   (`packages/harness/src/shared/session/sessionView.ts`): `holder`,
   `position`, `outcome`, `output` and `runStartedAt`. Rules no type
   states: `holder: 'here'` implies `outcome === null`, and `outcome` and
   `output` are set and cleared together. Readers rebuild the state from
   three of the fields each time (`isInterrupted`, `runStatusWord`,
   `isLive`, `isWorking`, `acceptsFollowUp`, and
   `packages/cli/src/runtime/headless/taskAttach.ts`). Proposed: one
   `standing` union (created; running or waiting, with its holder;
   interrupted; ended, with its outcome and output), so each reader
   switches on one case. Size when counted: about 34 `.holder` reads, 25
   `outcome` null tests and 29 `position` equality tests, many in the TUI
   and UI. `SessionViewSchema` is on the `./schemas` entry and the service
   protocol, so its digest and the API reports move. More than 600 lines,
   mostly in the UI and CLI. Needs the owner's go and a session that works
   on the UI and CLI.
