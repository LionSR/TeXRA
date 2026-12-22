// Single source of truth for the docs publishing boundary.
//
// This is imported by `.vitepress/config.js` (as VitePress `srcExclude`) and by
// `../scripts/check-root-docs.mjs` (the CI gate that fails a PR introducing an
// unclassified root-level doc). Keep this file dependency-free — no imports —
// so the gate can run with bare Node, without installing the docs sub-project.
//
// Intended public root surface for texra.ai. VitePress is opt-out: it publishes
// root markdown files and content directories unless `srcExclude` blocks them.
// The boundary gate treats `publicRootDocs` / `publicRootDirs` as the explicit
// public surface and `srcExclude` as internal. Static assets under public/ are
// served as-is and are fine to expose.

// Root-level markdown intentionally published to texra.ai. `changelog.md`,
// `changelog-0.x.md` and `terms.md` are generated into the docs root at build time by the
// `sync-content` script (from repo-root CHANGELOG.md, CHANGELOG-0.x.md and TERMS_OF_SERVICE.md) and
// are .gitignored; they are listed here so the boundary gate does not flag them
// as unclassified in a checkout where the build has run.
export const publicRootDocs = [
  'index.md',
  'worldline.md',
  'providers.md',
  'work-using-texra.md',
  'changelog.md',
  'changelog-0.x.md',
  'terms.md',
];

// Root-level directories whose contents are published (minus any per-page
// exclusions in `srcExclude`). `api/` holds a tracked landing page; its
// `harness/` and `llm/` folders are copied by `sync-content` from the packages'
// generated references and .gitignored.
export const publicRootDirs = ['guide', 'api'];

// Sources excluded from the public build. Root-level *.md entries are internal
// docs; `name/**` entries exclude whole internal directories.
export const srcExclude = [
  'README.md',
  'dev/**',
  'architecture/**',
  'supabase/**',
  'node_modules/**',
];
