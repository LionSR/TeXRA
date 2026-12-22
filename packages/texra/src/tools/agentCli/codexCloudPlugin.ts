/** The Codex Cloud plugin: the `codex_cloud` tool and its threads, its
 *  availability check, its icon and its card. It is apart from the Codex
 *  plugin so that a person turns on work that leaves this computer by
 *  itself. */

// Third-party imports
import { Effect } from 'effect';

// Local imports
import { definePlugin, ToolProbeFailed } from '@texra-ai/worldline/plugins';
import type { CodexCloudThreads } from './agentCliSessionStores';
import {
  installCommandLines,
  preferredInstallCommand,
} from './availabilityProbes';
import { codexCloudAccountLine } from './cliAccounts';
import {
  CODEX_CLOUD_DEFAULT_MODEL,
  CODEX_CLOUD_ICONS,
  codexCloudCli,
  codexCloudModelOptions,
  findCodexCloudCli,
} from './codexCloud';
import { CODEX_INSTALL } from './codexPlugin';
import { CliBinaries, cliBinariesLayer } from './vendorPackages';
import type { ToolInstallAction } from '@texra/shared/settingsView/settingsViewMessages';
import { texraPlugin } from '@texra/tools/texraPlugin';

export const codexCloud = texraPlugin({
  defaultModel: CODEX_CLOUD_DEFAULT_MODEL,
  listModels: codexCloudModelOptions,
  // Its agent cannot call a tool on this computer.
  remote: true,
  ...definePlugin<CliBinaries, CodexCloudThreads>({
    ...codexCloudCli.plugin,
    id: 'codex-cloud',
    // The binary found, kept while the plugin is on.
    processLayer: cliBinariesLayer,
    availability: {
      check: () =>
        Effect.gen(function* () {
          const cli = yield* findCodexCloudCli.pipe(
            Effect.mapError(
              (cause) => new ToolProbeFailed({ message: cause.message, cause }),
            ),
          );
          return cli.problem === undefined
            ? { available: true, statusDetail: yield* codexCloudAccountLine() }
            : {
                available: false,
                statusDetail: `${cli.problem} Install or update with: ${preferredInstallCommand(CODEX_INSTALL)}`,
              };
        }),
    },
  }),
  icons: CODEX_CLOUD_ICONS,
  terminalOutput: [codexCloudCli.tool.definition.name],
  dashboard: {
    name: 'Codex Cloud',
    description:
      "OpenAI Codex agents that work in OpenAI's cloud, from your project's GitHub repository. Their threads and files stay there.",
    setup: {
      get actions(): readonly ToolInstallAction[] {
        return [
          {
            kind: 'guide',
            text:
              'Install the Codex CLI, 0.175.0 or later (choose one):\n\n' +
              `${installCommandLines(CODEX_INSTALL)}\n\n` +
              'Then run `codex login` and sign in with your ChatGPT account.\n' +
              'An API key does not work with Codex Cloud.',
          },
          { kind: 'install', command: preferredInstallCommand(CODEX_INSTALL) },
          { kind: 'auth', command: 'codex login' },
          { kind: 'url', url: 'https://learn.chatgpt.com/docs/cloud' },
        ];
      },
      configNotes:
        'Requires the native `codex` binary, which starts and follows the cloud threads.',
    },
  },
});
