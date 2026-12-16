# Storage, shared schemas and build scripts: open items

Date: 2026-11-20
Status: proposed
Origin: a find-simplification pass on 2026-11-20 over the harness's session
controllers, `shared/`, `common/`, `utils/`, `platform/` and the repo's
scripts. Its other findings landed; this note keeps one naming decision and
the candidates that were checked and declined. The pass's text is in git
history.

## Open

1. **`scripts/code-sandbox-worker.mjs` is named for one of the facts it
   holds.** It embeds the code sandbox worker, but every bundle imports it
   for `harnessBundleOptions` (the worker plugin, the WASM loader, the build
   identity, `keepNames`). Renaming it after the bundle options touches its
   importers (`scripts/bundle-fixture.mjs`,
   `packages/harness/scripts/bundle.mjs`,
   `packages/desktop/esbuild.main.mjs`,
   `packages/extension/esbuild.config.mjs`,
   `packages/cli/scripts/build-bundle.mjs`) and `vitest.config.mjs`.
   Decision: rename it, or leave the name with a header that says what else
   it holds.

## Checked and left

- **`run`, `pragmaValue` and `STORE_FILE_SUFFIXES` moved out of
  `packages/harness/src/controllers/session/storeAside.ts`** into their one
  consumer, `packages/harness/src/controllers/session/storeSchema.ts`: no
  owner changes and nothing is deleted.
- **Unexporting `PluginProgram`**
  (`packages/harness/src/common/plugins/pluginPrograms.ts`): it is read only
  in its file, but it types a field of an exported interface, so the export
  is the honest surface.
- **`safeParseJson`**
  (`packages/harness/src/common/parsing/safeParseJson.ts`): a thin
  `Result.try` wrapper, but it has several callers and names the `unknown`
  result once.
- **Containment checks written by hand in scripts**
  (`scripts/verify-desktop.mjs`, `scripts/check-guidance-refs.mjs`,
  `scripts/vscode-host-e2e-suite.cjs`,
  `packages/harness/scripts/forgotten-exports.mjs`): a script cannot import
  the harness's `isPathWithin`, and each compares paths it built itself.
