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

// Pages that were merged into another. Released apps and other sites still link
// to the old addresses, and GitHub Pages serves only files. The build writes a
// redirect for each, which the build output check allows.
export const movedPages = {
  launch: '/',
  'guide/first-run': '/guide/quick-start',
  'guide/best-practices': '/guide/writing',
  'guide/workflows/polish-a-draft': '/guide/writing',
  'guide/latex-tools': '/guide/writing',
  'guide/latex-diff': '/guide/writing',
  'guide/latex-compilation': '/guide/writing',
  'guide/working-with-figures': '/guide/writing',
  'guide/tikz-figures': '/guide/writing',
  'guide/working-with-overleaf': '/guide/writing',
  'guide/programs': '/guide/agents',
  'guide/agent-architecture': '/guide/agents',
  'guide/multi-agent-workflows': '/guide/agents',
  'guide/agent-integrations': '/guide/agents',
  'guide/custom-agents': '/guide/customizing',
  'guide/memory': '/guide/customizing',
  'guide/progress-board': '/guide/vscode',
  'guide/file-management': '/guide/configuration',
  'guide/acknowledgments': '/guide/open-source',
};
