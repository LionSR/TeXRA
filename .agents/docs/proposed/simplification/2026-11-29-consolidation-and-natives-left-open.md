# Consolidation and natives: what the 2026-11-29 audit left open

Date: 2026-11-29
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library or Effect provide. Three read-only surveys
(the harness and llm; the app and hosts; scripts, config and test support),
each told to skip what the 2026-11-21 to 2026-11-28 notes landed, left open
or declined. These landed in the PR that adds this note:

- `deviceCodeDetail` and `verificationTarget`
  (`packages/texra/src/controllers/modelAccess/subscriptionProviders.ts`) for
  the device-code prompt desktop and the extension each built, and the
  verification URL three hosts each chose
- `statIfPresent` and `realPathIfPresent` beside `entryTypeIn`
  (`packages/harness/src/utils/files/fsEntryExists.ts`) at seven app sites
  and three harness sites that recovered `meansAbsent` by hand
- `PositiveIntSchema` in the harness (beside `NonNegativeIntSchema`) and in
  llm (beside `CountSchema`) at thirty-five inline
  `Schema.Int.check(Schema.isGreaterThan(0))`, with three local aliases gone
- the `plugin.fact` row's fields read from `ToolFactSchema`
- `formatWordList`, `formatResultCount` and `PROVIDER_KEY_COPY.placeholder`
  at one bypass each in the UI copy
- `ByteSize.format` at two hand-divided byte limits, `URL.parse` at two
  parse-twice endpoint checks, `Predicate.hasProperty` at one guard, and
  `loadAgentsMd` without the probe its read already answers
- `texraIn` and `hostWindow` in `packages/cli/scripts/validate-run.mjs` for
  seven and three copies
- `approvalRunAfterCrash` beside `waitingRunAfterCrash`
  (`src/test-kernel/support/storeFaults.ts`), and three suites on the
  support module's `writeSkill`, `pathExists` and `startedRun`

## Open

Items 1 to 3 of the 2026-11-28 note and items 1, 3 and 6 of the 2026-11-27
note are unchanged. `buildCli` in
`packages/desktop/tests/e2e/serviceFixture.ts` is a fifth hand-spawned
`build-bundle.mjs` for item 1 of the 2026-11-28 note.

1. **Three desktop e2e specs repeat the one-app-per-file lifecycle**
   (`screenshots.spec.ts`, `trajectories.spec.ts`, `workspaceTabs.spec.ts`
   under `packages/desktop/tests/e2e/`): the same `beforeAll` launch and the
   same `afterAll` close, profile removal and renderer-error check. One
   helper in `electronApp.ts` that registers both hooks and takes what to
   prepare before the launch serves all three; it was not written here
   because the e2e suites run only nightly and this run could not run them.
2. **`validate-artifacts.mjs` builds two specifier patterns by hand**
   (`packages/harness/scripts/validate-artifacts.mjs`) beside the
   `moduleSpecifier` it imports from `declarations.mjs`. Reading the
   specifier once and comparing names also catches a bare
   `import 'openai'`, which the provider pattern misses, so the check gets
   stricter; confirm no built declaration trips it first.
3. **`serviceClient.spec.ts` finds the project store by prefix twice**
   beside `findWorkspaceStoragePath` (`electronApp.ts`), which returns a path
   before the directory exists; the polled caller needs an existence guard.
4. **`Effect.flatMap(TestSession, sessionHandleOf)` is written in eight
   suites.** A static on `TestSession`
   (`src/test-kernel/support/testKernel.ts`) is no shorter per site; it
   removes four local constants.

## Checked and declined

- **`Predicate.isObject` in `agentChild.ts`.** It narrows to an index
  signature over `unknown`, which the spread that follows does not accept.
- **One `AbortController` for the four listeners in `sessionSurfaces.ts`.**
  Lint keeps `new AbortController()` to one file.
- **`reportCheckFailures` in `verify-desktop.mjs`.** The owner calls
  `process.exit(1)` where the script sets `process.exitCode`, which lets a
  stage's output finish writing.
- **`IS_WINDOWS` at two `process.platform` checks**
  (`loginShellEnvironment.ts`, `terminalCleanup.ts`). Neither file imports
  the node entry, and the expression is no longer than the import.
- **`HttpClientResponse.filterStatusOk` in the trace viewer.** It changes
  the message a failed load shows.
- **`node:assert` for the two validators' three-line `assert`.** An uncaught
  failure then prints the assertion's fields after the message.
- **`readJson` at four synchronous script reads.** The owner is in the
  extension packaging module, which the other scripts do not otherwise load.
- **`scriptRequestCallLines` for the CLI's two call lists.** One wraps each
  line as a row, so each caller would map the result again.
- **`Number.clamp` in `compaction.ts`** and **a shared `{ size, mtimeMs }`
  stamp for `pluginHooks.ts` and `pluginDigest.ts`.** One site, and two
  callers of a two-line expression.
