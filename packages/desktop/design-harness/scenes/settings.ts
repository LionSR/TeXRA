// Settings scenes: the real settings view, fed the messages its host posts.
// The Plugins page lists one fixture row of each kind; General › Approval
// holds the approval policy the Tools page used to. The Git page shows the
// identity fields under their toggle, and the two Models pages one provider
// with an endpoint and a switch and one group of models under the helper
// model's row.
import { html, type TemplateResult } from 'lit';

import '@ui/settings/SettingsApp';
import { SETTINGS_VIEW_COMMANDS } from '@texra/shared/ipc';
import type {
  ModelSelectionPage,
  PluginRow,
} from '@texra/shared/settingsView/settingsViewMessages';
import type { ProviderKeyStatus } from '@texra/shared/settingsView/profileViewMessages';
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
      source: 'github.com/acme/lean-mathlib',
      commit: '3f2a9c1d7e4b5a6f',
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
        warning: 'Billed at the priority rate.',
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
      current: [
        {
          name: 'model-large',
          label: 'Model Large',
          enabled: true,
          locked: false,
          contextWindow: '1M',
          cost: '$5 / $25',
          isExpensive: true,
          availability: 'provider-key',
        },
        {
          name: 'model-small',
          label: 'Model Small',
          enabled: true,
          locked: false,
          contextWindow: '200k',
          cost: '$1 / $5',
          isExpensive: false,
          availability: 'provider-key',
        },
      ],
      deprecated: [],
    },
  ],
  helperChoices: [
    { name: 'model-small', label: 'Model Small' },
    { name: 'model-large', label: 'Model Large' },
  ],
  helperModel: 'model-small',
};

/** The settings view on one page, its data posted as the host would. */
function settingsAt(tab: SettingsTarget): TemplateResult {
  queueMicrotask(() => {
    window.postMessage({ command: SETTINGS_VIEW_COMMANDS.SET_TAB, tab }, '*');
    window.postMessage(
      {
        command: SETTINGS_VIEW_COMMANDS.UPDATE_HOST_STATE,
        patch: {
          plugins: { rows: ROWS, mcpWarnings: [] },
          profile: PROFILE,
          models: MODELS,
        },
      },
      '*',
    );
  });
  return html`<div
    id="frame"
    style="width: 900px; height: 1100px; overflow: hidden; background: var(--wa-color-surface-default)"
  >
    <settings-app></settings-app>
  </div>`;
}

export const settingsScenes: Record<string, () => TemplateResult> = {
  'settings-plugins': () => settingsAt('plugins'),
  'settings-approval': () => settingsAt('general/approval'),
  'settings-git': () => settingsAt('general/git'),
  'settings-keys': () => settingsAt('models/keys'),
  'settings-models': () => settingsAt('models/models'),
};
