# Consolidation and natives: what the 2026-12-06 audit left open

Date: 2026-12-06
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library, Effect or the test runner provide. It took the
open test-support items of the 2026-11-30 and 2026-12-03 notes first, then
two read-only surveys of production code (the harness, llm and the app; the
hosts and the build scripts), each told to read the notes from 2026-11-30
on and `.agents/docs/refuted-candidates.json` first. Both ran a duplicate
detector over every production file; neither found duplicated logic larger
than the items below.

These landed in the PR that adds this note:

- `publishTestRows` (`src/test-kernel/support/sessionTestUtils.ts`) returns
  once the session's view holds the rows (item 5 of the 2026-11-30 note,
  widened from `publishTestRunStart` to the helper under it). Twenty-nine
  hand-written drains and `Continuation.vitest.ts`'s `start` are gone.
- The desktop e2e fixture states six of its waits as locator assertions
  (item 1 of the 2026-11-30 note), with `desktopReady` and `firstScreen`
  each written once. The desktop suite passes on Linux under Xvfb.
- `DesktopSettingsIpc.vitest.ts` waits with `vi.waitFor` on the config
  value (item 2 of the 2026-12-03 note).
- `scripts/sdk-package-entries.mjs` holds `sdkBundleOptions`, `runNode` and
  `runTsc` for the harness and llm builds.
- `scopedDisposable` (`packages/extension/src/frontend/vscode/vscodeEvents.ts`)
  for eight acquire-and-dispose pairs in the extension.
- `isFileTableExhausted`
  (`packages/texra/src/tools/lean/direct/leanServerPool.ts`) reads
  `causeChain`.
- `readWrittenPng` (`packages/cli/src/chat/tui/input/clipboardImage.ts`)
  for the macOS and Windows clipboard readers.

Item 3 of the 2026-11-30 note (a 1-based line number declared seven ways)
had already landed as `OneBasedLineSchema`.

## Open

Items 1 and 2 of the 2026-12-05 note, items 1 and 2 of the 2026-12-04 note
and items 2 and 6 of the 2026-11-30 note are unchanged, as is the string
order decision in
`.agents/docs/proposed/simplification/2026-12-04-audit-near-exhausted-and-string-order-decision.md`.

1. **`validate-run.mjs` spawns and captures a child four ways**
   (`packages/cli/scripts/validate-run.mjs`: `hostWindow`, `watchTask`, the
   SDK ask and `attach`). Each accumulates stdout and stderr, joins
   `liveChildren` and builds a close promise, two of them by hand. A
   file-local helper saves about ten lines and would add `hostWindow` to
   `liveChildren`; it wants a `validate:run` pass with a provider key,
   which this audit cannot make.
2. **`runTexraPty` writes its finish guard twice** in the same file
   (`settle` and `rejectWithKill`). Four lines, behind the same run.

## Checked and declined

- **`splitMediaFiles` as `Arr.partition`**
  (`packages/texra/src/controllers/session/taskFiles.ts`): Effect v4's
  `partition` takes a `Result`, so the call is no shorter than the loop.
- **`Map.groupBy` in `checkForgottenExports`**
  (`packages/harness/scripts/forgotten-exports.mjs`): tried; the grouped
  values are the records, so the names need a second map and the result is
  the same length.
- **`firstFittingCandidate` as `Array.prototype.find`**
  (`packages/cli/src/runtime/terminal/terminalText.ts`): a type predicate
  over `T | false | undefined` is no clearer than the loop.
- **Passing `isFileTableExhausted` to `Effect.catchIf` without the
  lambda**: a predicate over `unknown` widens the error type the handler
  and every later `catchTag` see.
- **Set algebra with `Set.prototype.difference`** at seven
  `.filter((x) => !set.has(x))` sites: not in the ES2024 library the
  `tsconfig.json` names.
- **`sortedJson` (`packages/llm/src/api/continuation.ts`) on a stable
  stringify package, and `failureReply.ts`'s comparison on
  `isDeepStrictEqual`**: the first feeds a stored hash; the second differs
  on prototypes, `undefined` fields and `toJSON`.
- **`uploadCache.ts`'s first-in-first-out memo on Effect `Cache`**: the
  call site is synchronous.
- **`Stream.timeout` for `background.ts`'s deadline**: it times each pull,
  not the whole stream.
- **`HttpClientResponse.filterStatusOk` in the trace viewer**
  (`packages/trace-viewer/src/traceHostBridge.ts`): the load error a
  person reads would change from "Failed to fetch trace.json: 404" to
  Effect's status error.
- **A `panelOptions` getter for the two webview panels** and a
  `describeResult` for two sites in `validate-run.mjs`: two sites each.
- **An on/off `acquireRelease` helper for event emitters** in the desktop
  and the CLI: three plain sites across two packages; the rest guard a
  destroyed window.
- **A `runIdOf('…')` test helper** for `Schema.decodeSync(RunIdSchema)(…)`
  in thirty-six suites: no line saved.
