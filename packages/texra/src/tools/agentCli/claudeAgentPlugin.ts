/** The Claude Code CLI plugin: the `claude_code` tool and its sessions, its
 *  availability check and its card. */

// Third-party imports
import { Effect, Layer } from 'effect';

// Local imports
import { definePlugin } from '@texra-ai/worldline/plugins';
import type { ClaudeAgentSessions } from './agentCliSessionStores';
import {
  installCommandLines,
  preferredInstallCommand,
  probeSdkBinaryStatus,
  type InstallCommands,
} from './availabilityProbes';
import {
  CLAUDE_AGENT_DEFAULT_MODEL,
  ClaudeAccountLimits,
  claudeAgentModelOptions,
  claudeCodeCli,
} from './claudeAgent';
import { claudeAccountLine } from './cliAccounts';
import {
  findClaudeBinaryPath,
  importClaudeAgentSdk,
} from './claudeAgentImport';
import { CliBinaries, cliBinariesLayer } from './vendorPackages';
import type { ToolInstallAction } from '@texra/shared/settingsView/settingsViewMessages';
import { texraPlugin } from '@texra/tools/texraPlugin';

/** A global npm install leaves Windows only shims TeXRA cannot spawn, so
 *  Windows gets winget's native binary. */
const CLAUDE_CODE_INSTALL: InstallCommands = {
  brew: 'brew install --cask claude-code',
  win32: 'winget install Anthropic.ClaudeCode',
  default: 'npm install -g @anthropic-ai/claude-code',
};

export const claudeAgent = texraPlugin({
  defaultModel: CLAUDE_AGENT_DEFAULT_MODEL,
  listModels: claudeAgentModelOptions,
  ...definePlugin<CliBinaries | ClaudeAccountLimits, ClaudeAgentSessions>({
    ...claudeCodeCli.plugin,
    id: 'claude-code',
    // The binary found and what the CLI said of its account's quota, kept
    // while the plugin is on.
    processLayer: Layer.merge(cliBinariesLayer, ClaudeAccountLimits.layer),
    availability: {
      check: Effect.fn('claudeAgent.availability')(function* () {
        const status = yield* probeSdkBinaryStatus({
          importSdk: importClaudeAgentSdk,
          findBinary: findClaudeBinaryPath,
          importFailedLabel: 'Claude Code SDK import failed',
          binaryLabel: 'Claude Code SDK loaded but native `claude` binary',
          install: CLAUDE_CODE_INSTALL,
        });
        if (!status.ok)
          return { available: false, statusDetail: status.message };
        return {
          available: true,
          statusDetail: yield* claudeAccountLine(status.binaryPath),
        };
      }),
    },
  }),
  icons: { [claudeCodeCli.tool.definition.name]: 'robot' },
  dashboard: {
    name: 'Claude Code',
    description:
      'Claude Code agent runtime for delegating code exploration, editing, and shell tasks.',
    setup: {
      get actions(): readonly ToolInstallAction[] {
        return [
          {
            kind: 'guide',
            text:
              'Install the Claude Code CLI (choose one):\n\n' +
              `${installCommandLines(CLAUDE_CODE_INSTALL)}\n\n` +
              'Or use the native installer from https://claude.com/code (recommended).\n' +
              'See: https://code.claude.com/docs/en/setup\n\n' +
              'Authentication (choose one):\n' +
              '  • Store an Anthropic API key in TeXRA, or set ANTHROPIC_API_KEY\n' +
              '  • claude login         : OAuth sign-in (Pro/Max subscription, recommended)\n' +
              '  • claude setup-token   : long-lived OAuth token (CLAUDE_CODE_OAUTH_TOKEN)\n' +
              '  • ANTHROPIC_API_KEY    : environment variable with Console API key',
          },
          {
            kind: 'install',
            command: preferredInstallCommand(CLAUDE_CODE_INSTALL),
          },
          { kind: 'auth', command: 'claude login' },
          { kind: 'url', url: 'https://code.claude.com/docs/en/setup' },
        ];
      },
      configNotes: 'Requires the native `claude` binary.',
    },
  },
});
