# Native methods and existing owners: open items

Date: 2026-11-15
Status: proposed

Origin: the scheduled audit of 2026-11-15 for duplicated logic and
hand-written versions of what Node, the language or Effect provides, with
the follow-up sweeps of 2026-11-16, 2026-11-17 and 2026-11-22 that were
recorded in the same note. What those runs landed is in git history; one
item is still open. Checked against the tree on 2026-12-15.

## Open

1. **The bundle banner rebuilds `__filename` and `__dirname` from
   `import.meta.url`** (`scripts/esm-cjs-globals-banner.mjs`), where every
   script now reads `import.meta.dirname` and `import.meta.filename`. The
   banner runs inside the packaged desktop and CLI bundles
   (`packages/desktop/esbuild.main.mjs`,
   `packages/cli/scripts/build-bundle.mjs`), so the change wants a packaged
   smoke run of both.

## Checked and left

- **One `rank` for reasoning efforts**
  (`packages/llm/src/models/reasoningChoice.ts` and
  `packages/texra/src/tools/agentCli/codexConfig.ts` each write
  `EFFORT_SCALE.indexOf(effort)`): a new llm export for a one-expression
  idiom.
- **`raisedBy` in `packages/harness/src/logger/formatLogData.ts` imported
  from the errors module**: the logger is the bottom layer and imports
  nothing in the harness.
- **`globSync` in `packages/texra/src/platform/defaults/commandDirs.ts` on
  Node's `fs.glob`**: the app's other use of `glob` needs `hasMagic`,
  `magicalBraces` and `windowsPathsNoEscape`, so the dependency stays, and
  converting one site would add a second glob implementation whose dotfile
  and Windows path rules nobody has checked.
- **`editDistance` (`packages/cli/src/chat/tui/commands/editDistance.ts`)
  on effect/cli's suggester**: that module is internal, counts a
  transposition as two edits and caps the distance at 2.
- **`resolveStreamColor`
  (`packages/cli/src/runtime/platform/cliContext.ts`) on
  `stream.hasColors()`**: Node reads `FORCE_COLOR` as a color depth and
  ignores `TERM=dumb` for a forced value, so the CLI's `0`/`false`/`no`
  rules would change.
- **The update-check latch
  (`packages/cli/src/runtime/platform/updateChecker.ts`) and the cached
  reads in `cliContext.ts` as `Effect.cached`**: each runs before any
  runtime exists, or is read synchronously.
- **`drainAndStop`'s warning fiber in
  `packages/texra/src/telemetry/UsageLogService.ts` as
  `Effect.timeoutOrElse`**: the wait must not be abandoned at the deadline,
  only reported.
- **The `dispose` of `packages/desktop/src/main/desktopProjects.ts` (a
  `reduce` of `Effect.ensuring`) as `Effect.forEach`**: `ensuring` runs
  every later dispose after an earlier one fails or dies; `forEach` stops
  at the first failure.
