# Consolidation and natives: what the 2026-12-08 audit left open

Date: 2026-12-08
Status: proposed

Origin: the scheduled audit for duplicated logic and hand-written versions
of what the standard library, Effect or Node provide. It started from a
duplicate scan over normalized three-, four-, five- and seven-line windows of
every tracked source and script file (tests and the harness examples left
out), read for pairs that cross a package or host, then read each pair.

These landed in the PR that adds this note:

- **One owner stages a tool edit's preview files.** Both hosts wrote the
  two staged copies through `writeApprovalTempFiles` but each decided the
  directory around them: the desktop made a temp directory per request and
  removed it on failure and at the end, the extension kept a persistent
  folder under workspace storage and unlinked the two files.
  `stageApprovalFiles`
  (`packages/texra/src/controllers/approval/tempFileManager.ts`) now makes a
  fresh temp directory per request, removes it with a failed write, and its
  `cleanup` removes it at the end. The extension's previews move from
  `<workspace storage>/tool-edit-previews` to the OS temp directory; a
  folder an earlier build left there is not touched.
- **One desktop signing check.** `verifyMacSigning` and
  `verifyWindowsSigning` (`scripts/verify-desktop.mjs`) were the same forty
  lines over different variable lists and wording; a `SIGNING` table holds
  those, and `verifySigningEnv` runs one check.

## Open

The open items of the 2026-12-07 note are unchanged.

## Checked and declined

- **`Effect.catchCauseIf(…, (c) => !Cause.hasInterruptsOnly(c), …)` for the
  ten `catchCause` sites that answer an interruption with `Effect.interrupt`**
  (`requestAnswerer.ts`, `windowHost.ts`, `ToolEditApprovalController.ts`,
  `chatSessionController.ts`, …). It keeps the caught error in the error
  channel, where each site promises `never`; the sites that answer an
  interruption with `Effect.void` swallow an inner fiber's interruption,
  which `catchCauseIf` would propagate. Both are the open decision of
  `.agents/docs/proposed/simplification/2026-11-14-reading-a-failed-cause.md`.
- **`envVar` written in both `packages/harness/src/utils/system/envFlags.ts`
  and `packages/llm/src/providers/credentials.ts`**: llm cannot import the
  harness, and exporting llm's for the harness's public `/node` entry would
  be a re-export of six lines.
- **`{ version, refreshed: version !== undefined }` in the CLI's and the
  desktop's update checks**: two lines each, and the brew fetch answers the
  same shape with its own `refreshed`.
- **`adoptLoginShellEnvironment`'s warning at the CLI service and the
  desktop entry**: each message says what that host runs without the
  environment.
- **`normalizeLineEndings` and the `--check` argument in
  `scripts/sync-notice-files.mjs` and `scripts/sync-package-contributes.mjs`**:
  three lines each, and the two normalize different line endings.
- **The two previews' `readProposedContent`**: the extension reads the
  editor's document, which holds unsaved edits; the desktop reads the file
  its editor saved.
