# Responsibility audit: what the 2026-12-07 run left open

Date: 2026-12-07
Status: proposed
Origin: the scheduled audit for confused or overlapping responsibilities,
on `main` at `ef400ae`. It took the open items of
`2026-12-06-responsibility-audit-left-open.md` that need no product or
security call, which were the terminal's four ways of reading a task.

The problem the landed findings share: the terminal has two families of
task commands (`texra tasks`, over the service, and `texra history` /
`texra resume` / `/resume`, over the project's store), and each family
answered "which task is this, is it here, and what is it called" for
itself.

Landed in the PR that adds this note, one commit each:

- A task id is read one way (item 11 of the 2026-12-06 note).
  `resolveTaskId` (`packages/cli/src/runtime/history.ts`) takes a full id
  or a unique prefix for `texra resume`, `texra history show|delete` and
  `/resume <id>`, with the matching rule and the ambiguity error
  `texra tasks` uses.
- Whether a task is in this project is `RunRecords.exists` (item 10):
  `readResumeConfig` is the one read both resumes take, and
  `history show` and its Markdown export ask the same question. A run
  listed without a configuration is no longer "not found" to a resume.
- `/resume` and `texra history list` name a task by `RunView.title`
  (item 9). The fifth text column of `history list` changes for a task
  with an input file; the JSON entry keeps its fields and gains `title`.
- `texra tasks attach` prints the margins
  `packages/cli/src/chat/tui/panes/transcriptEntryLayout.ts` declares
  (the part of item 5 that needs no call).

## Open

1. **A call's working root** (item 4 of the 2026-12-06 note) cannot be
   one field that replaces `ToolEnv.workingDirectory`: `resolveToolPath`
   (`packages/harness/src/tools/pathResolution.ts`) branches on its
   absence to answer workspace-relative paths through the confined
   workspace view. So the fix is a second, derived field on `ToolEnv`
   (`packages/harness/src/tools/core/ToolTypes.ts`), which is part of the
   plugin surface, for five readers that each write one `??`. The two
   readers that need a string with no folder open
   (`packages/harness/src/agent/runtime/loop/runLoop.ts`, `'.'`;
   `packages/harness/src/agent/runtime/loop/hooks.ts`, `''`) would still
   differ. Needs the call on a public field.
2. **The reader and `/tasks` keep their denser blank-row rule**
   (`packages/cli/src/chat/tui/state/transcriptLines.ts`), the rest of
   item 5: whether it stays is a design call.
3. **`history delete <prefix>` deletes by a unique prefix**, as every
   other id argument now reads one. If a deletion should require the full
   id, `runHistoryDelete` (`packages/cli/src/commands/history.ts`) is the
   one place to say so.
4. **`texra history list`'s JSON entry carries `inputBasename` and
   `description`** (`CliHistoryEntry`), which no surface reads now that
   rows are titled by `title`. They are in the documented script
   contract (`docs/guide/texra-cli.md`), so dropping them is a contract
   change.
5. Items 1 to 3, 6 to 8, 12 and 13 of the 2026-12-06 note are unchanged.
