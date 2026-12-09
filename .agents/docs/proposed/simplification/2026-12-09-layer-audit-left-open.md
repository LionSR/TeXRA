# Logic in the wrong layer: what the 2026-12-09 audit left open

Date: 2026-12-09
Status: proposed
Origin: a scheduled audit for abstraction-layer violations, on `main` at
`3e89e2a`. It took the open items of the
[2026-12-08 note](2026-12-08-layer-audit-left-open.md) that no longer wait
on another PR, then swept machine facts (`process.platform`, `process.env`,
`node:os`) read above `utils/system`.

The PR that adds this note lands three findings, one commit each. Their
theme: a fact the lower layer owns, decided in the layer above it.

- **Image and PDF conversion leaves the run runtime**
  (`packages/harness/src/utils/files/mediaConversion.ts`). #14505 had put it
  beside its one reader while it still named a config port; it imports only
  the logger and utils now.
- **The person's shell is read once** (`userShell`): the setup probe read
  `SHELL` first on Windows, the system prompt `ComSpec`.
- **Which calls start a child run is one table** (`childRunOf`): the
  tool-run sentence counted only `agent`, the script stage all three. A
  program call now reads as "ran a program", a `self` call as an agent.

## Open

1. **Two image measures.** `isOversizedImage`
   (`packages/harness/src/tools/attachments.ts`) and `getImageDimensions`
   (`mediaConversion.ts`) both call `image-size`; one treats unreadable
   bytes as not oversized, the other fails. A shared reader would need both
   policies, so it saves nothing until one of them changes. Left also
   because #15425 edits `attachments.ts`.
2. **The image processor's version command is written twice.**
   `IMAGE_TOOL_COMMANDS` (`mediaConversion.ts`) and the `gm` row's version
   arguments in `packages/texra/src/shared/constants/latexToolchain.ts` both
   say GraphicsMagick has no `--version`. The harness cannot read the app's
   table; the app could read the harness's, but its row also carries install
   hints, so the table would still name the tool. Decide whether the app's
   dependency banner should ask the harness which processor it found.
3. Items 3 to 6 of the 2026-12-08 note stand: each is a display decision
   (header-restating sections, a tab's waiting status, the queued model, a
   per-plan listing rule).

## Checked and left

- `packages/texra/src/housekeeping/artifactFiles.ts` folds file-name case
  on Windows and macOS itself; it is the only reader of that rule.
- `childRunBudget.ts` reads `os.availableParallelism()` at the one place
  the budget is sized.
- The raw `HOME` reads in `packages/texra/src/platform/defaults/commandDirs.ts`
  are #15425's.
