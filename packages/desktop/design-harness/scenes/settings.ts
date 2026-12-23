// Settings scenes: the real settings view, answered with one host state.
// The Plugins page lists one fixture row of each kind; General › Approval
// holds the approval policy. The Git page shows the
// identity fields under their toggle, and the two Models pages one provider
// with an endpoint and a switch and one group of models under the helper
// model's row. The Subscriptions page shows one account in use with its
// usage, one that needs a sign-in and two detected coding-agent CLIs; the
// LaTeX page shows a missing tool with its install command and the
// recommended editor settings.
import { html, type TemplateResult } from 'lit';

import '@ui/settings/SettingsApp';
import type {
  ModelSelectionPage,
  PluginRow,
} from '@texra/shared/settingsView/settingsViewMessages';
import type { ProviderKeyStatus } from '@texra/shared/settingsView/profileViewMessages';
import {
  DEFAULT_LATEX_SETTINGS_STATUS,
  type SettingsHostState,
} from '@texra/shared/settingsView/settingsViewMessages';
import type { SettingsTarget } from '@texra/shared/settingsView/settingsTarget';

const ROWS: PluginRow[] = [
  {
    kind: 'texra',
    item: {
      id: 'lean4',
      name: 'Lean 4 Proof Assistant',
      description:
        'Interact with Lean 4 projects: check diagnostics, inspect terms, and manage files.',
      tools: ['lean_diagnostics', 'lean_file', 'lean_project', 'lean_inspect'],
      setup: { status: 'available', installActions: [] },
      switch: 'always-on',
    },
  },
  {
    kind: 'texra',
    item: {
      id: 'wolfram',
      name: 'Wolfram Language',
      description:
        'Wolfram Language through wolframscript, which agents run from the shell.',
      tools: [],
      setup: {
        status: 'not-found',
        statusLabel: 'Needs wolframscript',
        installActions: [
          {
            kind: 'guide',
            text: 'Requires the "wolframscript" command-line tool.',
          },
          { kind: 'url', url: 'https://www.wolfram.com/engine/' },
        ],
      },
      switch: 'off',
    },
  },
  {
    kind: 'installed',
    plugin: {
      name: 'lean-mathlib',
      origin: {
        kind: 'git',
        url: 'https://github.com/acme/lean-mathlib.git',
        commit: '3f2a9c1d7e4b5a6f3f2a9c1d7e4b5a6f3f2a9c1d',
      },
      path: '/plugins/lean-mathlib',
      version: 'v1.2',
      enabled: true,
      trusted: true,
      code: [],
      skillCount: 2,
      commandCount: 0,
      agentCount: 0,
      programs: [],
      mcpServers: ['mathlib-search'],
    },
  },
  {
    kind: 'mcp',
    name: 'arxiv-mcp',
    command: 'npx -y arxiv-mcp-server',
  },
];

const PROFILE: ProviderKeyStatus[] = [
  {
    provider: 'anthropic',
    displayName: 'Anthropic',
    keyUrl: 'https://example.com/keys',
    status: 'secret',
    customEndpoint: '',
    providerSettings: [
      {
        key: 'texra.example.fastMode',
        label: 'Fast mode',
        description: 'Answer sooner at a higher price per token.',
        link: { url: 'https://example.com/pricing', label: 'Pricing' },
        value: true,
      },
    ],
  },
  {
    provider: 'openai',
    displayName: 'OpenAI',
    keyUrl: 'https://example.com/keys',
    status: 'none',
    customEndpoint: null,
    providerSettings: [],
  },
];

const MODELS: ModelSelectionPage = {
  groups: [
    {
      provider: 'anthropic',
      label: 'Anthropic',
      models: [
        {
          value: 'model-large',
          label: 'Model Large',
          enabled: true,
          locked: false,
          context: '1M',
          cost: '$5 / $25',
          isExpensive: true,
          availability: 'provider-key',
        },
        {
          value: 'model-small',
          label: 'Model Small',
          enabled: true,
          locked: false,
          context: '200k',
          cost: '$1 / $5',
          isExpensive: false,
          availability: 'provider-key',
        },
      ],
    },
  ],
  helperChoices: [
    { value: 'model-small', label: 'Model Small' },
    { value: 'model-large', label: 'Model Large' },
  ],
  helperModel: 'model-small',
};

const SUBSCRIPTION_AUTH: SettingsHostState['subscriptionAuth'] = {
  chatgpt: {
    accounts: [
      { key: 'a', email: 'ada@example.com', signedIn: true },
      { key: 'b', email: 'grace@example.com', signedIn: false },
    ],
    active: { key: 'a', email: 'ada@example.com', signedIn: true },
    preferSubscription: true,
  },
  grok: {
    accounts: [{ key: 'c', email: 'ada@example.com', signedIn: true }],
    active: { key: 'c', email: 'ada@example.com', signedIn: true },
    preferSubscription: true,
  },
};

const CLI_AGENTS: SettingsHostState['cliAgents'] = [
  {
    id: 'claude-code',
    name: 'Claude Code',
    detail: 'Signed in as ada@example.com (Max 20x).',
    enabled: true,
  },
  {
    id: 'antigravity',
    name: 'Antigravity',
    detail: 'Signed in as ada@example.com (Google OAuth).',
    enabled: false,
  },
];

const SUBSCRIPTION_USAGE: SettingsHostState['subscriptionUsage'] = {
  plans: [],
  accounts: {
    chatgpt: {
      a: {
        plan: 'chatgpt-subscription',
        at: 9_900_000,
        windows: [
          {
            name: '5h',
            percentUsed: 42,
            resetAt: 20_000_000,
            windowMinutes: 300,
          },
          { name: 'weekly', percentUsed: 93, resetAt: 400_000_000 },
        ],
      },
    },
    grok: {},
  },
};

const LATEX: SettingsHostState['latex'] = {
  ...DEFAULT_LATEX_SETTINGS_STATUS,
  platform: 'darwin',
  platformManagerInstalled: true,
  dependencies: {
    ...DEFAULT_LATEX_SETTINGS_STATUS.dependencies,
    compiler: {
      installed: true,
      paths: ['/Library/TeX/texbin/latexmk', '/Library/TeX/texbin/pdflatex'],
    },
  },
  editor: {
    latexWorkshopInstalled: true,
    recommended: {
      outDir: true,
      autoRevealExclude: false,
    },
  },
};

/** What the scene's host answers `state` with. */
const STATE = {
  plugins: { rows: ROWS, mcpWarnings: [] },
  profile: PROFILE,
  models: MODELS,
  subscriptionAuth: SUBSCRIPTION_AUTH,
  subscriptionUsage: SUBSCRIPTION_USAGE,
  cliAgents: CLI_AGENTS,
  latex: LATEX,
} satisfies SettingsHostState;

export function settingsAt(tab: SettingsTarget): TemplateResult {
  const app = document.createElement('settings-app');
  app.connect(({ client, message }) => {
    if (message._tag !== 'Request' || message.tag !== 'state') return;
    const answer = { _tag: 'Chunk', requestId: message.id, values: [STATE] };
    queueMicrotask(() => app.receive({ client, message: answer }));
  });
  app.show(tab);
  return html`<div
    id="frame"
    style="width: 900px; height: 1100px; overflow: hidden; background: var(--wa-color-surface-default)"
  >
    ${app}
  </div>`;
}

export const settingsScenes: Record<string, () => TemplateResult> = {
  'settings-plugins': () => settingsAt('plugins'),
  'settings-approval': () => settingsAt('general/approval'),
  'settings-git': () => settingsAt('general/git'),
  'settings-subscriptions': () => settingsAt('models/subscriptions'),
  'settings-latex': () => settingsAt('latex/dependencies'),
  'settings-latex-editor': () => settingsAt('latex/vscode'),
  'settings-keys': () => settingsAt('models/keys'),
  'settings-models': () => settingsAt('models/models'),
};
