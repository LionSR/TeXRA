// What texra.ai publishes. VitePress publishes every Markdown file it finds, so
// `srcExclude` is everything at the docs root that is not named here: a new
// file or directory stays off the site until it is added to one of these lists.

import { readdirSync } from 'node:fs';
import { join } from 'node:path';

// `changelog.md`, `changelog-0.x.md` and `terms.md` are written into the docs
// root by `sync-content` and are not committed.
const publicRootDocs = [
  'index.md',
  'worldline.md',
  'providers.md',
  'work-using-texra.md',
  'changelog.md',
  'changelog-0.x.md',
  'terms.md',
];

// `api/harness/` and `api/llm/` are also written by `sync-content`.
const publicRootDirs = ['guide', 'api'];

export const srcExclude = readdirSync(join(import.meta.dirname, '..'), {
  withFileTypes: true,
})
  .filter(
    ({ name }) =>
      !publicRootDocs.includes(name) && !publicRootDirs.includes(name),
  )
  .map((entry) => (entry.isDirectory() ? `${entry.name}/**` : entry.name));

// Pages that were merged into another. Released apps and other sites still link
// to the old addresses, and GitHub Pages serves only files. The build writes a
// redirect for each.
export const movedPages = {
  launch: '/',
  'guide/quick-start': '/guide/#quick-start',
  'guide/first-run': '/guide/#quick-start',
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
  'guide/open-source': '/work-using-texra#open-source',
  'guide/acknowledgments': '/work-using-texra#open-source',
};
