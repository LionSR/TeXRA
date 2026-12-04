# Consolidation and natives: what the 2026-12-04 audit left open

Date: 2026-12-04
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library, Effect or vitest provide. Three read-only
surveys (the harness and llm; the app and hosts; test support, suites and
scripts) and a fourth that read every note from 2026-11-28 to 2026-12-03
for consolidation items that needed no decision and were still open in the
tree. The harness and llm survey returned nothing: every repeated block,
name, literal and schema fragment it compared is either declined in an
earlier note, a stored shape kept apart on purpose, or one expression per
site. The app survey returned five items of about forty lines. Most of what
landed is open work from earlier notes and the suites.

These landed in the PR that adds this note:

- `SessionViewAccess` carries `current()` beside `changes`, and the update
  fiber's `SubscriptionRef` leaves the shape: item 5 of the 2026-12-03
  evening note's session part. A run handle and a bound view take the
  access itself.
- `SessionHandleInit` is `OpenOptions` plus the roots, read in the public
  words (`persistent`, `answeredFromView`): item 2 of the same part.
  `OpenOptions` is declared beside it in
  `packages/harness/src/agent/runtime/SessionHandle.ts`, because the layer
  check lets `agent/` import nothing from `effect/`; the public export is
  the same.
- The CLI's self-update command is one shell line
  (`packages/cli/src/runtime/platform/updateChecker.ts`), which was a
  command and its arguments joined at both readers.
- `renderProviderLink` in the provider key list and `renderInstallActions`
  in the LaTeX tab, each for a button block the file wrote twice.
- `withServer` (`packages/texra/src/tools/lean/direct/leanServerPool.ts`)
  maps an unreadable folder to `LeanFileUnreadable`, which two of its three
  callers did.
- In the suites: `testBinding` in the host-free model fixtures, used by
  `pricing.vitest.ts` (item 1 of the 2026-12-03 note); `it.live` and a
  scoped temp dir in `UtilsCore.vitest.ts` (item 3), and a scoped temp dir
  in `PromptBuilder.vitest.ts`; `VALIDATION_MODEL_ID` and `validationConfig`
  beside `validationHost` (item 4; eighteen inline sites, not a dozen);
  `globalValuesOver` taking the storage root; `execOn` for five raw
  rewrites of a store file in `sessionEvents.vitest.ts`.

## Open

Item 2 of the 2026-12-03 note and items 1, 2, 3, 5 and 6 of the 2026-11-30
note are unchanged.

1. **`SessionOwner` and `Sessions` are still one interface twice** (item 1
   of the 2026-12-03 evening note's session part). The proposal there, the
   owner layer building `Sessions` itself, does not pass the layer check:
   `sessionOf` and the `Sessions` tag are in `effect/`, above
   `controllers/session/sessionLayer.ts`. The two shapes that do pass are
   moving the owner layer's body into `makeSessions` (the session map and
   its three functions become exports of `sessionLayer.ts`, three more than
   the one tag deleted) or moving the `Sessions` tag down beside
   `SessionOwner`. Which layer names the process's sessions is the
   decision.
2. **The session's roots handed to its owners by hand** (item 3 of the same
   part). Checked: each builder would trade a parameter for a
   `yield* SessionWorkspace`, and `RunRegistryInit.roots` is read in a
   class method outside a generator, so reading it from context is longer
   than the field. No line is saved; it is worth doing only with item 1.
3. **The CLI validators repeat the validation model id**
   (`packages/cli/scripts/validate-run.mjs`, twenty-five inline copies;
   `packages/cli/scripts/sdk-harness.ts`;
   `packages/desktop/tests/e2e/serviceClient.spec.ts`). They run in other
   processes and cannot import the kernel's constant; a file-local constant
   in `validate-run.mjs` needs that script's run, which this audit cannot
   make.
4. **`tempDirPlatform.ts` makes twelve host-free suites kernel tier.**
   `makeTempDir`, `useTempDirs` and `withTempDirEffect`
   (`src/test-kernel/support/tempDirPlatform.ts`) reach no host, but the
   file also holds `createTempDirPlatform`, which does. Splitting the file
   moves those suites into `npm run test:pure` and lets the pure suites
   that keep their own `mkdtempSync` use the helpers. It changes which
   project runs them and their shuffle order, so it wants a `Nightly` run.
5. **Seven CLI suites capture stdout and stderr by hand**
   (`ResumeCommand`, `OverleafCloneCommand`, `CliRootArgs`, `ExecuteCli`,
   `Pager`, `Doctor`, `SessionExitController`): two strings, two
   `spyOnStreamWrite` calls and a restore each. A `useCapturedStdio()`
   beside `spyOnStreamWrite` saves about thirty lines and renames about
   fifty reads.

## Checked and declined

- **`'Set API key'` from `INSTRUCTION_ACTION_BUTTON_LABELS`** at the
  session banner and the key list's tooltip (item 6 of the 2026-12-03 layer
  note): the lookup is longer than the two words, and the three texts are
  three controls' labels that happen to match.
- **One terminal minimum size** for `desktopPtyHost.ts` and
  `terminalPane.ts`: the renderer's clamp looks redundant beside the pty
  host's, but the size it sends is decoded as a positive integer before the
  host clamps it, and three lines do not pay for proving xterm never
  reports zero columns before layout.
- **`captionSmDeclarations`** (2026-11-28 callback note, item 2): the
  sibling `captionDeclarations` was declined as no shorter on 2026-11-28
  and the same holds here, two declarations for one interpolation.
- **"The run has saved steps"** (item 5 of the 2026-12-03 responsibility
  note): two of the three sites are one predicate and its negation; the
  third reads the two fields separately. A helper for two one-line sites
  crosses `shared/session` files for no line saved.
- **One `builtIn:` specifier builder** (2026-12-03 evening note, sandbox
  item 2): an export for three template literals, unchanged.
- **`UserQuestion.tsx` chrome rows from `borderedPanelChromeRows`**
  (2026-11-29 UI-kit note, item 4): the values must come out the same in a
  rendered frame, which wants the TUI's own check.
- **`TestSession.open()` handles** in `Continuation.vitest.ts`,
  `RunListing.vitest.ts` and `traceAssembler.vitest.ts`: one expression
  each.
- **`McpServerPlugin.vitest.ts`'s temp dir** on
  `makeTempDirectoryScoped`: it would need `FileSystem` provided at four
  more sites.
- **`slugify` against `settingsRowId`**, a frame-coalescing helper for
  three `requestAnimationFrame` guards, `classMap` for four class
  ternaries, and merging `showLoggedMessage` with `showLoggedInfoMessage`:
  none is shorter.
