---
name: releasing
description: Cut a TeXRA release — changelog, tags, GitHub Releases, and the desktop installer dispatch. Use when publishing a new version, cutting release tags, writing changelog entries for a release, or debugging the release/publish workflows.
---

# Releasing TeXRA

TeXRA ships three release tracks off the same commit, with identical
user-facing notes. Publishing is CI-driven
(`.github/workflows/release.yml`, fired by `release: published`) — the manual
steps are only: update the changelog, cut two tags, and create two GitHub
Releases. No local `vsce` / `ovsx` / `npm publish` invocation and no OTP. The
SDK packages are released apart from the app, on their own version and their
own `sdk-v` tag, by the same workflow (see "npm packages" below).
Stable releases follow the steps below; a preview (`X.Y.Z-preview.N`) follows
"Preview releases" further down and never touches the stable channel.

## Steps

1. **Changelog.** Move the `## Unreleased` content into a new
   dated `## [X.Y.Z] - YYYY-MM-DD` section, folding in anything that
   accumulated since a prior draft that never shipped. Commit it and push
   to `main`. The release also promises the
   store's contracts in `packages/harness/README.md`: "Durable invariants",
   "Storage failures", and "Generated files and deletion".

2. **Tags.** Cut both off that commit and push:

   ```bash
   git tag vX.Y.Z <sha> && git tag cli-vX.Y.Z <sha>
   git push origin vX.Y.Z cli-vX.Y.Z
   ```

   Both publish jobs and the desktop publish job refuse to run unless the
   newest `CI` run and the newest `Nightly` run on that commit are both green
   (`.github/actions/require-green-ci`). `CI` is the static checks and a
   compile; `Nightly` is every test suite, and no pull request or push runs
   it, so a release commit has one only if it was `main`'s tip at the
   scheduled run. Dispatch it on the tag and wait
   (`gh workflow run Nightly --ref vX.Y.Z`). A red, missing, or cancelled run
   of either fails the release job (a later push to `main` cancels the
   earlier commit's `CI` run): dispatch that workflow on the tag
   (`gh workflow run CI --ref vX.Y.Z`), then re-run the release job once
   both are green.

3. **GitHub Releases.** Create two, body = the changelog section for that
   version (extract with e.g.
   `awk '/^## \[X.Y.Z\]/{f=1} /^## \[PREV\]/{f=0} f' CHANGELOG.md`; versions before 1.0 are
   in `CHANGELOG-0.x.md`):

   - `gh release create vX.Y.Z --title vX.Y.Z --notes-file <notes>` — triggers
     `publish-extension`: builds the VSIX (`pnpm --filter texra build:fast`)
     and publishes to the VS Code Marketplace over Trusted Publishing (OIDC
     `id-token: write`, `vsce publish --oidc`; the publisher's Trusted
     Publishing policy names this repository and `release.yml`) and to Open
     VSX with the stored `OVSX_PAT`; both skip a version already published.
   - `gh release create cli-vX.Y.Z --title cli-vX.Y.Z --notes-file <notes>` —
     triggers `publish-cli`: `npm publish` from `packages/cli` over npm Trusted
     Publishing (OIDC `id-token: write`), so it runs unattended in CI.

4. **Desktop.** `.github/workflows/desktop-package.yml` is
   `workflow_dispatch`-only (**not** release-triggered). Build signed
   macOS/Linux/Windows installers and publish them to the public
   `texra-ai/texra-desktop-releases` repo by dispatching it on the tagged
   commit with `run_desktop_installers`, `require_desktop_signing`, and
   `publish_desktop_release_artifacts` all `true`, **and `release_tag` =
   `vX.Y.Z`**. The publish job fails closed on an empty `release_tag`, on one
   that does not match `packages/desktop/package.json`, and on one with no
   GitHub Release here or whose pre-release flag disagrees with the version,
   for every dispatch, stable as well as preview.

5. **`llm-zoo` pin.** `packages/llm/package.json` is the one workspace
   manifest that declares `llm-zoo`, pinned exactly; everything else imports
   the catalog from `@texra-ai/llm`. The edge functions need no bump:
   `log-usage-v2` stores the list price the client computed, and
   `log-usage`'s own pin (`supabase/functions/log-usage/deno.json`) prices
   only what 0.40 clients send.

## npm packages: `@texra-ai/llm` and `@texra-ai/worldline`

The SDK pair is released apart from the app: its own version, its own tag
(`sdk-vX.Y.Z`), cut only when what the two packages ship changed. The
`publish-sdk` job in `release.yml` publishes it over npm Trusted Publishing,
like the CLI. Both are releasable at 0.x.

- **One version for both.** `packages/llm/package.json` and
  `packages/harness/package.json` carry the same `version`;
  `packages/harness/scripts/publish-npm.mjs` refuses to publish when they
  differ. `bump-workspace-version.mjs` leaves both alone: set both by hand.
  The harness names `@texra-ai/llm` as a peer with `workspace:^`, which the
  pack writes as a caret range on that shared version, so llm publishes
  first.
- **Effect peers.** `effect`, `@effect/platform-node` and
  `@effect/sql-sqlite-node` are peers whose ranges come from the `peers`
  catalog in `pnpm-workspace.yaml`; its floor must equal the `catalog`
  versions the workspace builds against. Effect releases in patch lockstep,
  so an Effect bump raises both.
- **What the tarballs hold:** `dist/`, `docs/` (the API reference),
  `LICENSE.txt`, `NOTICE.txt`, `README.md` and `package.json`, with no
  `workspace:` or `catalog:` specifier left (`pack-sdk.mjs` checks the
  last).

Steps:

1. Set `version` in both manifests to `X.Y.Z` (or `X.Y.Z-preview.N`) and
   land it on `main`.
2. Tag the commit `sdk-vX.Y.Z` once its `CI` and `Nightly` runs are green, push the
   tag, and create the release (with `--prerelease` for a preview, which
   publishes under the npm dist-tag `preview`):

   ```bash
   git tag sdk-vX.Y.Z <sha> && git push origin sdk-vX.Y.Z
   gh release create sdk-vX.Y.Z --title sdk-vX.Y.Z --notes-file <notes>
   ```

3. `publish-sdk` checks the green CI, then runs `publish-npm.mjs`: it packs
   both once, installs those tarballs into a fresh consumer and runs the
   example, then publishes the same llm tarball and then the harness one. A version already on npm
   is skipped, so a failed job can be re-run as is. A version is permanent
   once published (`npm deprecate` is the only way back).
4. **Verify from the registry.** In an empty directory, `npm install
   @texra-ai/worldline @texra-ai/llm @effect/platform-node
   @effect/sql-sqlite-node effect` and import `@texra-ai/worldline`,
   `@texra-ai/worldline/node`, `@texra-ai/worldline/builtins` and
   `@texra-ai/worldline/plugins`.

**First publish, once per package.** npm attaches a Trusted Publisher only to
a package that exists, so the owner publishes the first version by hand,
then configures it:

1. `node packages/harness/scripts/publish-npm.mjs --dry-run` runs the
   example, then names both packages, the version and its dist-tag.
2. `npm login`, then `node packages/harness/scripts/publish-npm.mjs` (npm
   asks for the OTP).
3. On npmjs.com, for each of `@texra-ai/llm` and `@texra-ai/worldline`:
   Settings, Trusted Publisher, GitHub Actions, with this repository and the
   workflow `release.yml`, as for `@texra-ai/cli`. From then on, releases
   go through the tag.

## Preview releases

A preview is the same three tracks on a second channel that existing users
never receive unless they opt in. Every publish job decides the channel from
the package version **and** the GitHub pre-release flag, and fails closed when
the two disagree, so a preview cannot land on stable by a missing flag. The
one check is `scripts/release-version.mjs`, run by
`.github/actions/release-channel`; the module also holds the version grammar
and the Marketplace rule below.

- **Version scheme:** `X.Y.Z-preview.N`, N from 1. It is the one prerelease
  form the bump script and the workflows accept (`-beta`, `-rc` are rejected).
  Tags follow the stable pair: `vX.Y.Z-preview.N` and `cli-vX.Y.Z-preview.N`.
- **Marketplace numbering rule:** the VS Code Marketplace refuses semver
  suffixes and tells pre-release from stable only by version order and the
  `--pre-release` stamp, so a preview is cut for the `.0` of an **even-minor**
  train and `publish-extension` packages it as the bare `X.(Y+1).N`
  pre-release (`v1.0.0-preview.3` publishes as `1.1.3`, pre-release). From
  1.0 on, stable extension trains use even minor numbers (1.0, 1.2, ...); the
  check refuses, for any `v` tag (the desktop installers share it), an
  odd-minor stable version and a preview of a `.Z ≠ 0` or odd-minor version.
  Only the VSIX is renumbered; npm and the desktop installers carry
  `X.Y.Z-preview.N` as-is.
- **CLI:** `publish-cli` runs `npm publish --tag preview` for a preview version
  and `--tag latest` for a stable one, never the implicit default. Users opt in
  with `npm install -g @texra-ai/cli@preview`.
- **Desktop:** the same `desktop-package.yml` dispatch, with `release_tag` set
  to `vX.Y.Z-preview.N`. The publish step creates the release in
  `texra-ai/texra-desktop-releases` marked pre-release. The job takes the
  pre-release flag from this repository's release for `release_tag`, and
  refuses to attach installers when that flag or an existing release's in
  `texra-ai/texra-desktop-releases` disagrees with the version, to a tag that
  does not match `packages/desktop/package.json`, or when
  `DESKTOP_RELEASES_TOKEN` is unset.
- **No version bump:** `version-bump.yml` skips pre-releases, so the next
  preview number is set by hand (below).

Procedure:

1. Set the manifests and commit to `main`:
   `node scripts/bump-workspace-version.mjs --version X.Y.Z-preview.N` (or
   `--from vX.Y.Z-preview.(N-1)` to increment the previous one). The
   changelog keeps its `## Unreleased` section; previews do not get a dated
   entry.
2. Tag both off that commit and push, as for a stable release.
3. Create both GitHub Releases with `--prerelease`; the notes are the current
   `## Unreleased` section:

   ```bash
   gh release create vX.Y.Z-preview.N --prerelease --title vX.Y.Z-preview.N --notes-file <notes>
   gh release create cli-vX.Y.Z-preview.N --prerelease --title cli-vX.Y.Z-preview.N --notes-file <notes>
   ```

4. Dispatch `desktop-package.yml` on the tagged commit with the three booleans
   `true` and `release_tag` = `vX.Y.Z-preview.N`.

Verify on a throwaway tag before the first real preview of a train:

1. Push a commit whose manifests read `X.Y.0-preview.N` and cut only the
   `cli-v` tag and release, with `--prerelease`. In the `publish-cli` log the
   channel step must print `npm dist-tag preview`; then
   `npm view @texra-ai/cli dist-tags` must show `preview` at that version and
   `latest` unchanged.
2. Cut the `v` tag and release with `--prerelease`. The channel step must print
   the Marketplace number `X.(Y+1).N`, the VSIX must be named after it, and
   the Marketplace listing must show that version under "Pre-Release" with the
   stable listing untouched; Open VSX likewise.
3. Confirm `version-bump.yml` was skipped for the `v` tag (no
   `chore: bump version to ...` PR opened).
4. Recreate the `cli-v` release **without** `--prerelease` (`gh release delete`
   then create again) and confirm `publish-cli` fails at the channel step
   without publishing; delete the release and tag afterwards.
5. Dispatch `desktop-package.yml` with `release_tag` and confirm the
   `texra-ai/texra-desktop-releases` entry is marked pre-release.
6. `npm deprecate` / `npm dist-tag rm` and Marketplace unpublish are the only
   ways back for a published throwaway, so use a version number you are
   willing to burn (`N` high enough not to collide with a real preview).

## Gotchas

- **Every publish job asserts the release tag matches the corresponding
  `package.json` version and fails closed if it doesn't.** Cut the tags only
  after that manifest version is actually on `main`.
- **Take the version `version-bump.yml` proposes as-is, including at the end
  of a patch train.** `nextWorkspaceVersion` in
  `scripts/bump-workspace-version.mjs` bumps the patch (`X.Y.Z` to
  `X.Y.(Z+1)`) up to `.10`, then rolls `X.Y.10` over to a new minor with
  patch `0`: `0.(Y+1).0` on 0.x, and `X.(Y+2).0` from 1.0 on, stepping over
  the odd minor that is the previous train's Marketplace pre-release number
  and that `publish-extension` refuses as a stable version. So the automatic
  PR after a `1.Y.10` release already proposes `1.(Y+2).0`; no hand edit is
  needed.

- **`version-bump.yml` is gated to the plain `vX.Y.Z` tag only**, so it doesn't
  double-fire off the `cli-` tag, and it skips pre-releases entirely. It opens
  a PR bumping every package manifest to the next dev version, against `main`
  or, for a tag not on `main`, its `release/X.Y`; that PR does
  **not** touch `CHANGELOG.md`.

- **Every publish job fails closed on a channel mismatch.** A `-preview.N`
  version whose GitHub release is not marked pre-release, or a bare version
  whose release is, stops before anything is published. Delete the release,
  recreate it with the right flag, and the workflow re-runs.

- **Re-running an abandoned release.** If a tag/release for a version was
  created previously but the workflow never ran, re-running
  `gh release create` reuses the existing tag — pass no `--target` (an explicit
  `--target` on a tag that already has a commit 422s).

- **Installing a build of `main` as the desktop app.** The signing identity
  exists only as repository secrets, so a local package is not signed. Dispatch
  `desktop-package.yml` on `main` with `run_desktop_installers` and
  `require_desktop_signing` true and publishing off, download the macOS
  artifact, check it with `stapler validate` and `spctl -a -vv`, then move the
  installed app aside and copy the new one in. macOS refuses edits inside the
  installed bundle.

## Changelog content rules

Cover user-visible features and fixes in plain language, grouped into
Features, Bug Fixes, and (rarely) Breaking Changes. The rules most often
gotten wrong:

- Describe the net difference from the previous released version, not the
  sequence of commits made during development.
- Never document defects introduced and fixed before the release — intermediate
  implementation states are not release changes.
- Don't expose internal architecture, protocol names, schemas, or codenames;
  describe the effect in product terms.
- Exclude refactors, tests, and dependency maintenance with no user-visible
  effect.
