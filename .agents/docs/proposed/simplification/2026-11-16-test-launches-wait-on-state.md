# Test launches of the desktop app and the terminal UI: open items

Date: 2026-11-16
Status: proposed
Origin: two findings on root tooling from the 2026-11-15 design red-flag
audit. The PR that added this note made the terminal UI's validator wait on
published state instead of fixed delays and gave the desktop launches one
environment, one service stopper and one fixture bundle; that validator has
since been replaced. This note keeps what is still open; the earlier text and
its measurements are in git history.

## Open

1. **The packaged desktop smoke is a second launch harness.** The
   `smoke-package` stage of `scripts/verify-desktop.mjs` (with
   `scripts/smoke-process-utils.mjs`) launches the packaged app, decides it
   is ready by polling renderer markup (`main#app`, the progress view's
   shadow root, `.shell-project-workbench[data-session]`, the theme kind)
   and closes it with its own signal sequence. The e2e fixture
   (`packages/desktop/tests/e2e/electronApp.ts`, `launchTexraApp`) launches
   the dev build and waits on the flag the renderer publishes
   (`document.body.dataset.desktopReady`). The two share the launch
   environment (`testLaunchEnv`), the service stopper
   (`scripts/texra-services.mjs`) and the project seeding, and nothing else.
   - Proposed: one launcher. `launchTexraApp` takes the packaged executable
     from an environment variable the installer workflow sets from its
     matrix row, keeps the packaged run's environment allowlist as a policy
     argument, and both runs wait on published flags. The renderer
     publishes a second flag where the project workbench mounts, since
     `desktopReady` is set before the project list arrives. The packaged
     smoke becomes one spec in a `packaged` Playwright project; the
     `smoke-package` stage, `smoke-process-utils.mjs`,
     `defaultPackagedExecutables` and the markup poll go.
   - Needs: the renderer flag from the desktop owner, and a change to
     `.github/workflows/desktop-package.yml` (run `playwright test` under
     `xvfb-run` on Linux) that can only be checked in a dispatched installer
     run, since nothing else packages the app.
2. **`/login`'s rows do nothing while its account state loads.** The list
   of `packages/cli/src/chat/tui/forms/AccountAccessForm.tsx` mounts and
   listens at once, but a subscription row is disabled until the account
   state loads, so a hotkey typed in that window selects nothing. No key is
   lost between listeners (the case `useAsyncListForm` in
   `packages/cli/src/chat/tui/forms/_shared/useAsyncListForm.ts` fixed for
   the async `/` lists); the rows are not actionable yet. Proposed only if
   it shows up in use: hold keys until the account state loads, as
   `useAsyncListForm` does, with the list not listening meanwhile.
