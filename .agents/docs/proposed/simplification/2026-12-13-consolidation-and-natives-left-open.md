# Consolidation and natives: what the 2026-12-13 audit left open

Date: 2026-12-13
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library, Effect or Node provide. The duplicate scan
over normalized five-line windows and the greps for hand-written natives
both came back clean, so this run read the code by area (harness runtime,
harness tools and llm, the app, the three hosts, the build and check
scripts) for the same rule written in two places.

Landed in the PR that adds this note, one commit each:

- **An image resize removes the temp directory it made.**
  `FileSystem.makeTempFile` makes a directory around its file; the resize
  (`packages/harness/src/utils/files/mediaConversion.ts`) removed only the
  file, leaving an empty `resized-image-*` directory per oversized image.
  It now makes and removes its own directory, as the PDF conversion beside
  it does.
- **The desktop terminal's home directory is read by `readHomeDirectory`**
  (`packages/desktop/src/main/desktopProjectBindings.ts`), the last host
  caller of `os.homedir()` around it.
- **The scripts ask the TypeScript API one way** (`scripts/tsProject.mjs`):
  `rewrite-declaration-aliases.mjs` resolves an alias with
  `ts.resolveModuleName` instead of its own copy of the `paths` and
  extension rules (the emitted declarations are byte-identical), and the
  tsconfig read and the module-reference visitor, each written twice, have
  one definition. `check-api-report.mjs` now fails on a tsconfig that does
  not parse.
- **The next wake note's due time is computed once** (`nextWakeDue`,
  `packages/harness/src/agent/followUp/followUpMessages.ts`).
- **A run's line of launchers is read from the log**
  (`packages/harness/src/agent/runtime/runRelation.ts`): the walks took a
  reader callback and generic types every caller filled with `log.facts`.
- **`descendantRuns` takes no `includeRoot`**: no caller wanted the
  descendants without the root.
- **An editor extension install waits for the editor to register it**, in
  the editor integration's `install`, not in one of its three callers.
- **A diagnostics report puts its list under its header one way**
  (`withMessageList`, `packages/texra/src/tools/diagnosticFormatting.ts`).
- **`isStrictlyWithin` reads `relativeWithin`, and the telemetry install id
  reads `Schema.isUUID(4)`.**

## Open

The open items of the 2026-12-07 note are unchanged.

1. **The Responses continuation check passes the continuation's own origin
   to `coveredPrefix`** (`packages/llm/src/api/openaiResponsesLower.ts`,
   `responseInput`), which makes that function's origin test always true,
   and then repeats the test itself. Google passes the binding's origin
   (`packages/llm/src/api/googleInteractions.ts`). Passing the binding's
   origin here changes what the prefix fingerprint hashes from the stored
   origin to the binding's, and `sameModelOrigin` compares only part of
   `deployment`: if a binding ever differs from the stored origin in a
   field that comparison ignores, a continuation accepted today would be
   refused. It needs a decision on whether the two are equal field for
   field, and a live Responses run.
2. **Each codec normalizes an input part's media type its own way**
   (`anthropicMessages.ts`, `googleInteractions.ts`,
   `openaiResponsesCodec.ts`, `openaiResponsesLower.ts` and
   `takesImageType` in `protocol.ts`, all under `packages/llm/src/`):
   lowercased in some, parameters dropped in one, compared exactly for a
   PDF in another. The harness sends lowercase types without parameters,
   so nothing is wrong today. One normalizer on the part schema changes
   what the public schema accepts, which is the decision.
3. **"Emit once on subscribing if the window has focus" is written by each
   GUI host** (`packages/extension/src/progressView/ProgressViewProvider.ts`,
   `packages/desktop/src/main/desktopProjectBindings.ts`) against the
   contract in `packages/texra/src/controllers/session/openGuiWindow.ts`.
   Moving it into `openGuiWindow` is the same change as item 4 of
   `2026-11-29-evening-design-left-open.md` (the desktop reports focus
   twice on subscribe) and waits on that item.
4. **The VSIX file name is decided three times**
   (`packages/extension/package.json` `build:fast`,
   `scripts/verify-vsix-contents.mjs` and the "Locate built VSIX" step of
   `.github/workflows/release.yml`). The script can write the path to
   `$GITHUB_OUTPUT` as `scripts/release-version.mjs` does and the workflow
   step goes; only a release run confirms it.
5. **`defaultNodeStorageRoot`**
   (`packages/texra/src/platform/defaults/nodeStorage.ts`) calls
   `os.homedir()` around `readHomeDirectory`. What the storage root is
   where no home resolves is a product decision.

## Checked and declined

- **A `replaceAllUntilStable` for the three "replace until nothing
  changes" loops** (`controllers/session/draftPolish.ts`,
  `latex/latexdiff.ts`, `ui/markdown/latexPlaceholders.ts` under
  `packages/texra/src/`): one takes a replacer function and two a string,
  which `String.prototype.replaceAll` types as separate overloads, so the
  shared function is as long as the three loops it replaces.
- **`Map.groupBy` for the folder loop in
  `packages/texra/src/controllers/onboarding/agentHistoryProjects.ts`**:
  the loop filters, groups and sums in one pass; grouping first and
  reducing each group after is no shorter.
- **`runCliBuild` for `packages/extension/scripts/build-serve.mjs`**: it
  lives in `packages/cli/scripts/validationAgent.mjs`, which imports the
  validation model switch; an extension build should not load it.
- **`node:assert` for the `assert` of
  `packages/cli/scripts/validate-journeys.mjs`**: three lines, and the
  file's other open items want a run with a provider key.
- **The "live fetch" adapter of the CLI's and the desktop's update
  checks**: declined on 2026-12-08, unchanged.
- **The empty-key checks of `anthropicMessages.ts` and
  `googleInteractions.ts` moved into `fixedKey`**: credential code, left
  to its owner.
- **`Stream.timeout` for the background observation deadline**
  (`packages/llm/src/api/background.ts`): it is a per-pull idle timeout,
  not one deadline.
- **`Cause.hasInterruptsOnly` for `isInterruption`**
  (`packages/harness/src/platform/processRuntime.ts`): that one also
  reads a `Cause.Done` failure as an interruption.
- **`makeTempFileScoped` for the image resize**: its release dies on a
  removal failure, where `removeBestEffort` logs a warning.
