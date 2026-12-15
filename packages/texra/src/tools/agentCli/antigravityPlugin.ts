/** The Antigravity CLI plugin: the `antigravity` tool and its sessions, its
 *  availability check, its icons and its card. */

// Third-party imports
import { Effect } from 'effect';

// Local imports
import { definePlugin } from '@texra-ai/worldline/plugins';
import {
  AntigravitySessions,
  antigravitySessionsLayer,
} from './agentCliSessionStores';
import {
  antigravityAgent,
  AntigravityTool,
  findAntigravityBinary,
} from './antigravity';
import type { TexraPlugin } from '../registry';
import { texraPlugin } from '@texra/tools/texraPlugin';

const INSTALL = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
const INSTALL_WINDOWS =
  'powershell -c "irm https://antigravity.google/cli/install.ps1 | iex"';

export const antigravity: TexraPlugin = texraPlugin({
  ...definePlugin<never, AntigravitySessions>({
    id: 'antigravity',
    tools: [AntigravityTool],
    externalAgents: { [AntigravityTool.definition.name]: antigravityAgent },
    toggle: 'off',
    sessionLayer: antigravitySessionsLayer,
    availability: {
      check: () =>
        Effect.map(findAntigravityBinary, (binary) => ({
          available: binary !== undefined,
          statusDetail:
            binary === undefined
              ? `Antigravity CLI (\`agy\`) not found. Install with: ${INSTALL}`
              : `Antigravity CLI ready. Binary: ${binary}`,
        })),
    },
  }),
  icons: { antigravity: 'robot', antigravity_step: 'wrench' },
  terminalOutput: ['antigravity'],
  dashboard: {
    name: 'Google Antigravity CLI',
    description:
      'Google Antigravity agent runtime, driven over the Agent Client Protocol. Runs on your own Google sign-in.',
    setup: {
      actions: [
        {
          kind: 'guide',
          text:
            'Install the Antigravity CLI:\n\n' +
            `  ${INSTALL}  (macOS, Linux)\n` +
            `  ${INSTALL_WINDOWS}  (Windows)\n\n` +
            'Then run `agy` once and sign in with your Google account.',
        },
        { kind: 'install', command: INSTALL },
        { kind: 'auth', command: 'agy' },
        { kind: 'url', url: 'https://antigravity.google' },
      ],
      configNotes: 'Requires the `agy` binary on the search path.',
      authNote: 'Uses your Google sign-in in the Antigravity CLI',
    },
  },
});
