/** The Antigravity CLI plugin: the `antigravity` tool and its sessions, its
 *  availability check, its icons and its card. */

// Third-party imports
import { Effect } from 'effect';

// Local imports
import { definePlugin } from '@texra-ai/worldline/plugins';
import type { AntigravitySessions } from './agentCliSessionStores';
import {
  ANTIGRAVITY_ICONS,
  antigravityCli,
  AntigravityQuota,
  findAntigravityBinary,
} from './antigravity';
import { antigravityAccountLine } from './cliAccounts';
import type { TexraPlugin } from '../registry';
import { texraPlugin } from '@texra/tools/texraPlugin';

const INSTALL = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
const INSTALL_WINDOWS =
  'powershell -c "irm https://antigravity.google/cli/install.ps1 | iex"';

export const antigravity: TexraPlugin = texraPlugin({
  ...definePlugin<AntigravityQuota, AntigravitySessions>({
    ...antigravityCli.plugin,
    id: 'antigravity',
    // What the CLI last said of its account's quota, kept while the plugin
    // is on.
    processLayer: AntigravityQuota.layer,
    availability: {
      check: () =>
        Effect.gen(function* () {
          const binary = yield* findAntigravityBinary;
          if (binary === undefined)
            return {
              available: false,
              statusDetail: `Antigravity CLI (\`agy\`) not found. Install with: ${INSTALL}`,
            };
          const account = yield* antigravityAccountLine(binary);
          return { available: true, statusDetail: account };
        }),
    },
  }),
  icons: ANTIGRAVITY_ICONS,
  terminalOutput: [antigravityCli.tool.definition.name],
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
    },
  },
});
