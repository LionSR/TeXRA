# TeXRA documentation map

The public website and the repository's internal engineering notes share this
directory, but they have different publication boundaries.

## Public website source

- `index.md`, `providers.md`, and `work-using-texra.md` are
  public root pages, as are `changelog.md`, `changelog-0.x.md` and `terms.md`, which the
  `sync-content` script generates into the docs root at build time from the
  repo-root `CHANGELOG.md`, `CHANGELOG-0.x.md` and `TERMS_OF_SERVICE.md`.
- `guide/` contains public user guides, except pages explicitly excluded in
  `.vitepress/publicDocs.js`.
- `api/` contains the SDK guide pages (`index.md`, `durable-protocol.md`,
  `views-and-transcripts.md`, `plugins-and-codemode.md`, `model-layer.md`); its
  `harness/` and `llm/` reference folders are copied at build time from
  `packages/harness/docs/api/` and `packages/llm/docs/api/` by `sync-content`.
- `public/` contains static assets copied directly into the website.

`docs/.vitepress/publicDocs.js` is the source of truth for what VitePress may
publish. Moving a file under an excluded directory keeps it off the website,
but does not make it private: every tracked file is still visible in a public
Git repository.

## Engineering documentation

- `architecture/` documents current system boundaries and invariants
  (`YYYY-MM-DD-` prefix).
- `dev/` contains development procedures and release operations.
- Dated PRDs, proposals, and design notes live under `.agents/docs/` as
  `{lifecycle}/{class}/yyyy-mm-dd-topic.md`, outside this VitePress root so
  they are not published. See `.agents/docs/README.md`.

## Hosted-service material

- `supabase/` currently holds TeXRA Cloud database and deployment material.

This directory is excluded from the public website, not from the Git
repository. Supabase material remains here until it has been migrated to an
approved private repository, hash-verified, access-checked, and verified with a
deployment dry run. Only a later, separate change may remove the verified
source from a public release.
