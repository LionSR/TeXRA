# Consolidation and natives: what the 2026-12-07 audit left open

Date: 2026-12-07
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library, the web platform, Effect or Node provide. It
began with pattern counts over every tracked source file (JSON round-trip
clones, sorts and reversals of a copy, `length - 1` reads, `indexOf`
tests, `hasOwnProperty`, hand-written sleeps, deferreds, clamps, hashes,
plurals and ANSI escapes), which found no site to change. Three read-only
surveys followed, each on a lens no earlier note names and each told to
read the notes from 2026-11-23 on and
`.agents/docs/refuted-candidates.json` first: web-platform natives in the
UI trees; Effect and Node natives in the three hosts and `packages/llm`;
duplicates in the app, the harness's tools and utilities, and the build
scripts, with a duplicate scan over five-line windows.

The class is exhausted for a survey without a decision: the three surveys
returned about forty lines between them. The open items below are the ones
earlier notes already hold, and each waits for a decision or a run this
audit cannot make.

These landed in the PR that adds this note:

- `getComposedPathElement`
  (`packages/texra/src/ui/progress/components/composedPath.ts`) for two
  searches of an event's composed path written by hand: the desktop
  renderer's web-link click (`packages/desktop/src/renderer/main.ts`) and
  the request cards' key routing
  (`packages/texra/src/ui/progress/components/RequestPanels.ts`), which
  now checks the card's class where it asserted it.
- `scripts/verify-desktop.mjs` no longer filters a startup import's kind
  twice (`desktopStartupImportKinds` listed the two kinds
  `shouldTraverseStartupImport` accepts), and `hasMetafileEntryPointSuffix`
  is `some`.

## Open

Items 1 and 2 of the 2026-12-06 note, items 1 and 2 of the 2026-12-05
note, items 1 and 2 of the 2026-12-04 note and items 2 and 6 of the
2026-11-30 note are unchanged, as is the string order decision in
`.agents/docs/proposed/simplification/2026-12-04-audit-near-exhausted-and-string-order-decision.md`.

1. **`validate-run.mjs` drives a table of terminal steps twice**
   (`packages/cli/scripts/validate-run.mjs`, the two `/tasks` checks):
   the same eight lines find the step for the current phase, wait for its
   text and send its keys. A file-local function saves about five lines;
   like the two items of the 2026-12-06 note in that file, it wants a
   `validate:run` pass with a provider key.
2. **The programs a `program` call starts** (item 2 of the 2026-11-30
   note), looked at again: giving the program tool a `describe` also
   removes it from the tools the script tool's description declares, since
   `describedAtFreeze` (`packages/harness/src/agent/runtime/loop/step.ts`)
   leaves out every tool that describes itself. The change is that filter
   and two prompts, read as the resolved prompt.

## Checked and declined

- **`sessionOf` on `getComposedPathElement`**
  (`packages/desktop/src/renderer/main.ts`): the shell renders
  `data-session=""` before a project is active and the loop skips it, so
  the selector would be `[data-session]:not([data-session=""])`, which is
  harder to read than the loop.
- **`resolveMetafileImportPath` and the two map-building loops of
  `checkDesktopStartupBundles`** (`scripts/verify-desktop.mjs`) as one
  expression each: shorter by nine lines and no clearer.
- **`Stream.fromEventListener` for the desktop's emitters**: it takes
  `addEventListener`, and Electron's and Node's emitters have `on` and
  `off`.
- **`executeCommand` for the CLI's three direct `ChildProcess.make`
  sites** (`foregroundCommand.ts`, `browser.ts`, `clipboardImage.ts`):
  inherited stdio, a detached launch and capped binary output, none of
  which it offers.
- **A helper for revealing a file in the system file manager** at three
  extension sites: one call each, with different error handling.
- **`formatWordList` for the `.join(', ')` lists in
  `packages/texra/src/ui/copy/`**: it would change the wording.
- **`scrollIntoView` for the tab strip's scroll**
  (`packages/desktop/src/renderer/workbenchController.ts`): it also
  scrolls every scrollable ancestor.
- **A `CustomEvent` builder** for five dispatch sites: each has its own
  name, detail and options.
- **The `pnpm pack` and find-the-tarball steps** of
  `packages/harness/scripts/publish-npm.mjs` and `example-packed.mjs`:
  two lines, over run helpers that capture output differently.
- **`getFileStem` for `path.basename(x, path.extname(x))`** in
  `texTools.ts` and `artifactFiles.ts`: dotfiles and Windows separators
  come out differently.
