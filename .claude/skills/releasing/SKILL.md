---
name: releasing
description: Cut a TeXRA release — changelog, tags, GitHub Releases, and the desktop installer dispatch. Use when publishing a new version, cutting release tags, writing changelog entries for a release, or debugging the release/publish workflows.
---

# Releasing TeXRA

The app ships as three tracks off one commit with the same notes: extension, CLI
and desktop. The two SDK packages have their own version and tag. Publishing runs in
CI (`.github/workflows/release.yml`, on `release: published`); you write the
changelog, cut tags, create GitHub Releases and dispatch the desktop build. Only a
new npm package's first version is published by hand.

**Every publish job stops before publishing anything** when the tag and the
manifest version differ, when the version's channel and the release's pre-release
flag disagree, or when the newest `CI` or `Nightly` run on the commit is not green.

## Stable release

1. **Changelog.** Move `## Unreleased` into `## [X.Y.Z] - YYYY-MM-DD`, commit and
   push to `main`. The release also promises the store's contracts in
   `packages/harness/README.md`: "Durable invariants", "Storage failures", and
   "Generated files and deletion".
2. **Tags**, once that manifest version is on `main`:

   ```bash
   git tag vX.Y.Z <sha> && git tag cli-vX.Y.Z <sha>
   git push origin vX.Y.Z cli-vX.Y.Z
   ```

3. **Green runs.** No push or pull request runs `Nightly`, so a release commit has a
   run only if it was `main`'s tip at the scheduled time, and a later push cancels
   an earlier commit's `CI`. Dispatch what is missing and wait:

   ```bash
   gh workflow run Nightly --ref vX.Y.Z
   gh workflow run CI --ref vX.Y.Z
   ```

   If a release job already failed on this, re-run it once both are green.
4. **GitHub Releases.** The body of both is the changelog section:

   ```bash
   awk '/^## \[X.Y.Z\]/{f=1} /^## \[PREV\]/{f=0} f' CHANGELOG.md > <notes>
   gh release create vX.Y.Z --title vX.Y.Z --notes-file <notes>
   gh release create cli-vX.Y.Z --title cli-vX.Y.Z --notes-file <notes>
   ```

   `v` publishes the extension to the VS Code Marketplace (Trusted Publishing) and
   Open VSX (`OVSX_PAT`). `cli-v` publishes to npm (Trusted Publishing). Versions
   already published are skipped, so a failed job can be re-run. Versions before 1.0
   are in `CHANGELOG-0.x.md`.
5. **Desktop.** `.github/workflows/desktop-package.yml` is not triggered by a
   release. Dispatch it on the tagged commit with `run_desktop_installers` and
   `publish_desktop_release_artifacts` both `true`, and `release_tag` = `vX.Y.Z`.
   Publishing requires signed macOS artifacts. Set `require_desktop_signing` to
   `true` to require Windows signing too. With no Windows credentials and that
   option off, only macOS and Linux publish. Verify the installers, block maps
   and `latest*.yml` files under `desktop-vX.Y.Z` in `LionSR/TeXRA` together.
   Installed apps update from those files, so a published desktop tag is never
   replaced. The signing secrets are the `env` of that workflow's installer job. A
   partial set fails its `Verify signing secrets` step, and with none the build is
   unsigned.

Then `version-bump.yml` opens a PR with the next version, against `main`, or against
`release/X.Y` for a tag not on `main`. Take it as is: it rolls
`X.Y.10` over to the next even minor by itself.

`llm-zoo` is pinned in `packages/llm/package.json` alone. The edge functions need no
bump for a release.

## Preview release

`X.Y.Z-preview.N`, N from 1. Users get one only by opting in. `-beta` and `-rc` are
rejected. The check is `scripts/release-version.mjs`.

1. `node scripts/bump-workspace-version.mjs --version X.Y.Z-preview.N`, or
   `--from vX.Y.Z-preview.(N-1)`. Commit to `main`. Keep `## Unreleased`; a preview
   gets no dated section. No PR bumps the version afterwards.
2. Tag `vX.Y.Z-preview.N` and `cli-vX.Y.Z-preview.N`, and get green runs as above.
3. Create both releases with `--prerelease`, with the `## Unreleased` section as
   notes.
4. Dispatch the desktop build with `release_tag` = `vX.Y.Z-preview.N`.

**Marketplace numbers.** The Marketplace refuses suffixes, so a preview is cut only
for the `.0` of an even minor and its VSIX is published as `X.(Y+1).N`
(`v1.0.0-preview.3` is `1.1.3`). Stable versions from 1.0 therefore use even minors.
npm and the installers keep the real version; npm uses the dist-tag `preview`.

**Before the first preview of a train**, prove the channel on a version number you
are willing to burn, since a published version cannot be taken back:

1. Release only `cli-v…-preview.N`. The log must print `npm dist-tag preview`, and
   `npm view @texra-ai/cli dist-tags` must show `latest` unchanged.
2. Release `v…-preview.N`. The VSIX must carry `X.(Y+1).N`, listed under
   "Pre-Release" with the stable listing untouched. Check Open VSX too, and that
   `version-bump.yml` was skipped.
3. Recreate the `cli-v` release without `--prerelease` and confirm that
   `publish-cli` fails without publishing. Delete that release and tag.
4. Dispatch the desktop build and confirm its release is marked pre-release.

## SDK: `@texra-ai/llm` and `@texra-ai/worldline`

Release these only when what they ship changed.

1. Set the same `version` in `packages/llm/package.json` and
   `packages/harness/package.json` by hand, and land it. The bump script leaves them
   alone, and `packages/harness/scripts/publish-npm.mjs` refuses two versions.
2. Once `CI` and `Nightly` are green on the commit:

   ```bash
   git tag sdk-vX.Y.Z <sha> && git push origin sdk-vX.Y.Z
   gh release create sdk-vX.Y.Z --title sdk-vX.Y.Z --notes-file <notes>
   ```

   Add `--prerelease` for a preview. The job packs both, runs the example against
   the tarballs in a fresh project, then publishes llm and then the harness.
3. Check from the registry: in an empty folder, install `@texra-ai/worldline
   @texra-ai/llm @effect/platform-node @effect/sql-sqlite-node effect`, and import
   `@texra-ai/worldline` and its `/node`, `/builtins` and `/plugins` entries.

**Effect** and its two companion packages are peers. Their ranges are the `peers`
catalog in `pnpm-workspace.yaml`, whose floor must equal the `catalog` version, so
an Effect bump raises both.

**A new npm package** needs one publish by hand, because npm attaches a Trusted
Publisher only to a package that exists: run `publish-npm.mjs --dry-run`, then
`npm login` and `publish-npm.mjs`, then on npmjs.com set Trusted Publisher to this
repository and `release.yml`.

## When something is stuck

- **A tag exists but its workflow never ran:** run `gh release create` again without
  `--target`, which fails with 422 on an existing tag.
- **Wrong channel:** delete the release and recreate it with the right flag.
- **A signed build of `main` for yourself:** dispatch `desktop-package.yml` on `main`
  with installers and signing on and publishing off. Check the artifact with
  `stapler validate` and `spctl -a -vv`, move the installed app aside and copy the
  new one in. macOS refuses edits inside an installed bundle.

## Changelog

Plain language, under Features, Bug Fixes and, rarely, Breaking Changes.

- Describe the difference from the last released version, not the commits. A defect
  introduced and fixed before the release is not an entry.
- Say what the user sees. No architecture, protocol names, schemas or codenames, and
  no refactors, tests or dependency updates they cannot notice.
