# Consolidation and natives: what the 2026-12-05 audit left open

Date: 2026-12-05
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library, Effect or vitest provide. Three read-only
surveys (the harness and llm; the app and hosts; test support, suites and
scripts), each told to read the notes from 2026-11-29 on and
`.agents/docs/refuted-candidates.json` first. The app and hosts survey
returned nothing it would stake a change on; the harness and llm survey
returned one function. What landed is that function and three open items
from the 2026-12-04 note.

These landed in the PR that adds this note:

- `src/test-kernel/support/tempDirs.ts` holds `makeTempDir`, `useTempDirs`
  and `withTempDirEffect`, apart from `createTempDirPlatform`, which builds
  the fake host (item 4 of the 2026-12-04 note). Twelve suites that reach
  no host are now computed as pure tier: 102 suites, from 90.
  `cleanupTempDirs` had one reader and is file-local.
- `useCapturedStdio` beside `spyOnStreamWrite` (item 5), used by
  `ResumeCommand`, `OverleafCloneCommand`, `CliRootArgs`, `ExecuteCli`,
  `Pager`, `Doctor`, `SessionExitController` and, to keep the command
  quiet, `InstallGithubAction`.
- `VALIDATION_MODEL` in `packages/cli/scripts/validationAgent.mjs` for the
  twenty-five launches in `validate-run.mjs` (item 3); `validate:run`
  passes with it.
- `nearestEffort` (`packages/llm/src/models/reasoningChoice.ts`) is
  `Arr.min` over one `Order`, checked equal to the loop it replaces over
  every subset and order of the effort scale.

## Open

Items 1 and 2 of the 2026-12-04 note, item 2 of the 2026-12-03 note and
items 1, 2, 3, 5 and 6 of the 2026-11-30 note are unchanged.

1. **Two more files name the validation model id**:
   `packages/cli/scripts/sdk-harness.ts` (twice) and
   `packages/desktop/tests/e2e/serviceClient.spec.ts` (four times).
   The first is TypeScript importing from a `.mjs` module with no
   declarations; the second runs under Playwright in another package. A
   constant each can read wants a typed home, which is the question.
2. **`TuiApprovalRetry.vitest.ts` captures stderr inside one test**
   (`src/test-kernel/cli/`), with its own finalizer. `useCapturedStdio`
   would capture for every test of a suite that mounts Ink; that wants the
   TUI's own check.

## Checked and declined

- **`Effect.flatMap(TestSession.open(...), sessionHandleOf)`** at nine
  sites in five suites and `storeFaults.ts`: each passes different roots
  and options, so a helper is the same expression under another name. The
  no-argument form already reads `testSessionHandle`.
- **The three pure suites with their own `mkdtempSync`**
  (`PublishedDeclarations`, `LeanServerPool`, `LeanTools`): `makeTempDir`
  would make each hook asynchronous and hand back a resolved path, for at
  most a line saved.
- **`clampOffset` as `clampListIndex(offset, max + 1)`**
  (`packages/cli/src/chat/tui/state/useScrollableOffset.ts`): six lines
  saved by calling a scroll offset a list index.
- **`toLines` in `unifiedDiff.ts` on `splitContentLines`**: the first keeps
  `\r`, the second does not, so diffs of CRLF files would change.
- **`languageForPath.ts` reading the extension with `hasExtension`**: the
  local code reads `.bashrc` as extension `bashrc`; the shared helper reads
  none.
- **`RetryRequestPanel.ts`'s tail on `appendTail`**: the panel counts
  graphemes, `appendTail` code units.
- **`truncateLineToWidth` (`approvalSummaries.ts`) on
  `truncateWithEllipsis`**: a different marker and a different count.
- **`~` expansion in `installedPlugins.ts` and `agentHistoryProjects.ts`**:
  three lines each across the harness boundary, with different home
  sources.
- **A shared `{ message: ensureError(cause).message, cause }` builder** for
  seven tagged errors: no site gets shorter.
