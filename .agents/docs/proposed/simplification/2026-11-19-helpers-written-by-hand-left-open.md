# Helpers written by hand: open items

Date: 2026-11-19
Status: proposed

Origin: the scheduled audit of 2026-11-19 for duplicated logic and
hand-written versions of what Effect or an existing helper already
provides. What it and the passes recorded after it landed is in git
history; one item is still open. Checked against the tree on 2026-12-15.

## Open

1. **`:host { display: block; }` is repeated in about 33 Lit components**
   under `packages/texra/src/ui/progress/components/` and
   `packages/texra/src/ui/settings/`. The `designTokens, commonViewStyles`
   pair already has one owner (`TexraElement` and `TexraSignalElement` in
   `packages/texra/src/ui/litBase.ts`); the host rule does not.
   - It cannot go into `designTokens` or the base classes: inline and flex
     hosts extend them and would change.
   - A shared `hostBlock` sheet, added to the components that want it,
     would hold it once.
   - It needs a visual check of both webviews, which an unattended run
     cannot do.

## Checked and left

- **The `firstLine` copies and the line splits in
  `packages/harness/src/tools/unifiedDiff.ts` and
  `packages/harness/src/tools/grep.ts` on `splitContentLines`**: they
  differ on purpose. A diff keeps a CRLF line's `\r`, grep drops every
  blank line, and the first-line helpers trim differently.
- **One resolver for plugin hook and server file pinning**
  (`packages/harness/src/common/plugins/pluginHooks.ts`,
  `packages/harness/src/common/plugins/pluginDigest.ts`): hooks hash an
  external file; servers record size and mtime and reject relative paths
  differently, so a shared resolver would carry both rules.
- **`Record.filter` over a union of structs** (`resultFields` in
  `packages/harness/src/shared/toolUse.ts`): `ReadonlyRecord` does not
  accept a union whose branches lack each other's keys.
- **`path.extname(x).toLowerCase()` as `getExtensionLowercase`** in the
  app: the harness helper is not on a public entry, and exporting it to
  replace a one-call native expression is not a gain.
- **`Effect.isSuccess` for the readable-file probe in
  `packages/cli/src/runtime/doctor.ts`**: the handler's annotated parameter
  is what makes a second error type fail to compile.
- **One helper for "copy the sign-in code, warn, say whether it copied"**
  (`packages/desktop/src/main/desktopSignInPresenters.ts`,
  `packages/extension/src/frontend/auth/subscriptionSignIn.ts`): eight
  lines in two hosts; a new app export would cost about as much.
