// .vitepress/config.js
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withMermaid } from 'vitepress-plugin-mermaid';
import { srcExclude } from './publicDocs.js';

const base = '/';

// Shared by every page that should show the guide navigation, including the
// root-level work page, which would otherwise render with no sidebar.
const apiSidebar = [
  {
    text: 'Guide',
    items: [
      { text: 'Worldline', link: '/worldline' },
      { text: 'Architecture', link: '/api/' },
      { text: 'Durable Protocol', link: '/api/durable-protocol' },
      { text: 'Views & Transcripts', link: '/api/views-and-transcripts' },
      { text: 'Plugins & Codemode', link: '/api/plugins-and-codemode' },
      { text: 'Model Layer (@texra-ai/llm)', link: '/api/model-layer' },
    ],
  },
  {
    text: '@texra-ai/worldline Reference',
    items: [
      { text: 'worldline', link: '/api/harness/' },
      { text: 'worldline/schemas', link: '/api/harness/schemas' },
      { text: 'worldline/transcript', link: '/api/harness/transcript' },
      { text: 'worldline/plugins', link: '/api/harness/plugins' },
      { text: 'worldline/builtins', link: '/api/harness/builtins' },
      { text: 'worldline/node', link: '/api/harness/node' },
      { text: 'worldline/host', link: '/api/harness/host' },
    ],
  },
  {
    text: '@texra-ai/llm Reference',
    items: [
      { text: 'llm', link: '/api/llm/' },
      { text: 'llm/node', link: '/api/llm/node' },
    ],
  },
];

const guideSidebar = [
  {
    text: 'Start',
    items: [
      { text: 'Introduction', link: '/guide/' },
      { text: 'Installation', link: '/guide/installation' },
      { text: 'Quick start', link: '/guide/quick-start' },
      { text: 'Models', link: '/guide/models' },
    ],
  },
  {
    text: 'Work',
    items: [
      { text: 'Research', link: '/guide/research-tools' },
      { text: 'Lean 4', link: '/guide/lean' },
      { text: 'Writing', link: '/guide/writing' },
      { text: 'Agents', link: '/guide/agents' },
      { text: 'Customizing', link: '/guide/customizing' },
    ],
  },
  {
    text: 'Apps',
    items: [
      { text: 'Desktop', link: '/guide/desktop' },
      { text: 'VS Code', link: '/guide/vscode' },
      { text: 'Terminal', link: '/guide/texra-cli' },
      { text: 'GitHub code review', link: '/guide/code-review' },
    ],
  },
  {
    text: 'Help',
    items: [
      { text: 'Settings', link: '/guide/configuration' },
      { text: 'Troubleshooting', link: '/guide/troubleshooting' },
      { text: 'Open source', link: '/guide/open-source' },
    ],
  },
];

// Pages that were merged into another. Released apps and other sites still link
// to the old addresses, and GitHub Pages serves only files.
const movedPages = {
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

const baseConfig = {
  title: 'TeXRA',
  base,
  description:
    'Open a new research direction with many models: an open-source workspace for theory, on the desktop, in your editor and in the terminal.',
  head: [['link', { rel: 'icon', href: `${base}favicon.svg` }]],
  themeConfig: {
    logo: '/favicon.svg',
    nav: [
      {
        text: 'Download',
        link: '/guide/desktop',
        activeMatch: '/guide/desktop',
      },
      {
        text: 'Docs',
        link: '/guide/',
        activeMatch: '/guide/(?!desktop)',
      },
      { text: 'Work', link: '/work-using-texra' },
      { text: 'SDK', link: '/worldline', activeMatch: '^/(worldline|api/)' },
      { text: 'Changelog', link: '/changelog', activeMatch: '/changelog' },
    ],
    sidebar: {
      '/guide/': guideSidebar,
      '/work-using-texra': guideSidebar,
      '/worldline': apiSidebar,
      '/api/': apiSidebar,
    },
    socialLinks: [{ icon: 'github', link: 'https://github.com/LionSR/TeXRA' }],
    search: {
      provider: 'local',
    },
    footer: {
      message: `<a href="${base}changelog">Changelog</a> · <a href="${base}terms">Terms of Service</a> · <a href="${base}providers">Providers</a> · <a href="${base}guide/open-source">Open Source</a>`,
      copyright:
        'Copyright © 2024-2026 TeXRA Team. Code licensed under Apache-2.0.',
    },
  },
  ignoreDeadLinks: true,
  markdown: {
    // VitePress v2 alpha does NOT wrap inline code in v-pre, so Vue
    // interpolates any `{{ ... }}` inside backticks — template-variable
    // references like `{{ INPUT_CONTENT }}` would render empty (or break the
    // build on filtered expressions like `{{ X | join(", ") }}`). Re-add
    // v-pre to every inline code token so the braces are shown literally,
    // matching how fenced code blocks already behave.
    config: (md) => {
      const defaultCodeInline =
        md.renderer.rules.code_inline ||
        ((tokens, idx, options, _env, self) =>
          `<code${self.renderAttrs(tokens[idx])}>${md.utils.escapeHtml(
            tokens[idx].content,
          )}</code>`);
      md.renderer.rules.code_inline = (tokens, idx, options, env, self) => {
        const token = tokens[idx];
        if (token.content.includes('{{') || token.content.includes('}}')) {
          token.attrSet('v-pre', '');
        }
        return defaultCodeInline(tokens, idx, options, env, self);
      };
    },
  },
  // The public/internal docs boundary lives in ./publicDocs.js (single source
  // of truth, shared with the scripts/check-root-docs.mjs CI gate).
  srcExclude,
  buildEnd: async ({ outDir }) => {
    for (const [from, to] of Object.entries(movedPages)) {
      const file = join(outDir, `${from}.html`);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(
        file,
        `<!doctype html><title>TeXRA</title><meta http-equiv="refresh" content="0; url=${to}"><link rel="canonical" href="${to}"><a href="${to}">This page has moved.</a>`,
      );
    }
  },
  vite: {
    vue: {
      template: {
        compilerOptions: {
          isCustomElement: (tag) => tag.startsWith('wa-'),
        },
      },
    },
  },
};

export default withMermaid(baseConfig, {
  mermaid: {},
  mermaidPlugin: { class: 'mermaid' },
});
