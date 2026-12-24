/** The Antigravity CLI plugin: the `antigravity` tool and its sessions, its
 *  availability check, its icons and its card. */

// Local imports
import { definePlugin } from '@texra-ai/worldline/plugins';
import type { AntigravitySessions } from './agentCliSessionStores';
import {
  ANTIGRAVITY_DEFAULT_MODEL,
  ANTIGRAVITY_ICONS,
  antigravityModelOptions,
  antigravityCli,
  AntigravityQuota,
  findAntigravityBinary,
} from './antigravity';
import {
  installCommandLines,
  probeCliBinary,
  type InstallCommands,
} from './availabilityProbes';
import { antigravityAccountLine } from './cliAccounts';
import { texraPlugin } from '@texra/tools/texraPlugin';

const INSTALL: InstallCommands = {
  default: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
  win32: 'powershell -c "irm https://antigravity.google/cli/install.ps1 | iex"',
};

export const antigravity = texraPlugin({
  defaultModel: ANTIGRAVITY_DEFAULT_MODEL,
  listModels: antigravityModelOptions(),
  ...definePlugin<AntigravityQuota, AntigravitySessions>({
    ...antigravityCli.plugin,
    id: 'antigravity',
    // What the CLI last said of its account's quota, kept while the plugin
    // is on.
    processLayer: AntigravityQuota.layer,
    availability: probeCliBinary({
      findBinary: () => findAntigravityBinary,
      binaryLabel: 'Antigravity CLI (`agy`)',
      install: INSTALL,
      accountLine: antigravityAccountLine,
    }),
  }),
  icons: ANTIGRAVITY_ICONS,
  terminalOutput: [antigravityCli.tool.definition.name],
  dashboard: {
    name: 'Antigravity',
    description:
      'Google Antigravity agent runtime, driven over the Agent Client Protocol. Runs on your own Google sign-in.',
    setup: {
      actions: [
        {
          kind: 'guide',
          text:
            'Install the Antigravity CLI:\n\n' +
            `${installCommandLines(INSTALL)}\n\n` +
            'Then run `agy` once and sign in with your Google account.',
        },
        { kind: 'install', commands: INSTALL },
        { kind: 'auth', command: 'agy' },
        { kind: 'url', url: 'https://antigravity.google' },
      ],
      configNotes: 'Requires the `agy` binary on the search path.',
    },
  },
});
