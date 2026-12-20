/** The Codex CLI plugin: the `codex` tool and its threads, its
 *  availability check, its icons and its card. */

// Third-party imports
import { Effect, Layer } from 'effect';

// Local imports
import { definePlugin } from '@texra-ai/worldline/plugins';
import type { CodexThreads } from './agentCliSessionStores';
import {
  installCommandLines,
  preferredInstallCommand,
  probeSdkBinaryStatus,
  type InstallCommands,
} from './availabilityProbes';
import { codexAccountLine } from './cliAccounts';
import { CODEX_ICONS, codexCli } from './codex';
import {
  CODEX_DEFAULT_MODEL,
  codexModelOptions,
  CodexRouteEfforts,
  codexRouteEffortsLayer,
} from './codexConfig';
import { findCodexBinaryPath, importCodexClass } from './codexImport';
import { CliBinaries, cliBinariesLayer } from './vendorPackages';
import type { ToolInstallAction } from '@texra/shared/settingsView/settingsViewMessages';
import { texraPlugin } from '@texra/tools/texraPlugin';

/** A global npm install leaves Windows only shims TeXRA cannot spawn, so
 *  Windows gets OpenAI's own installer: it puts a native `codex.exe` under
 *  `%LOCALAPPDATA%\\Programs\\OpenAI\\Codex\\bin`, a directory `commandDirs`
 *  searches, so the lookup finds it in the window that ran the install. */
const CODEX_INSTALL: InstallCommands = {
  brew: 'brew install codex',
  win32:
    'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"',
  default: 'npm install -g @openai/codex',
};

export const codex = texraPlugin({
  defaultModel: CODEX_DEFAULT_MODEL,
  listModels: codexModelOptions(),
  ...definePlugin<CliBinaries | CodexRouteEfforts, CodexThreads>({
    ...codexCli.plugin,
    id: 'codex',
    // The binary found and the levels each binary serves, kept while the
    // plugin is on.
    processLayer: Layer.merge(cliBinariesLayer, codexRouteEffortsLayer),
    // A binary lookup that errors (EACCES, EMFILE) stays on the error
    // channel, so the dashboard reports the check as failed rather than the
    // tool as not installed.
    availability: {
      check: () =>
        Effect.gen(function* () {
          const status = yield* probeSdkBinaryStatus({
            importSdk: importCodexClass,
            findBinary: findCodexBinaryPath,
            importFailedLabel: 'Codex SDK import failed',
            binaryLabel: 'Codex SDK loaded but native binary',
            install: CODEX_INSTALL,
          });
          if (!status.ok)
            return { available: false, statusDetail: status.message };
          const account = yield* codexAccountLine();
          return { available: true, statusDetail: account };
        }),
    },
  }),
  icons: CODEX_ICONS,
  terminalOutput: [codexCli.tool.definition.name],
  dashboard: {
    name: 'OpenAI Codex CLI',
    description:
      'OpenAI Codex agent runtime. Required by the Codex SDK for local code generation and analysis.',
    setup: {
      get actions(): readonly ToolInstallAction[] {
        return [
          {
            kind: 'guide',
            text:
              'Install the Codex CLI (choose one):\n\n' +
              `${installCommandLines(CODEX_INSTALL)}\n\n` +
              'On Windows, use the Windows command: it installs a native codex.exe,\n' +
              'which TeXRA needs (a global npm install there leaves only shell shims).\n' +
              'See: https://developers.openai.com/codex/cli\n\n' +
              'Authentication (choose one):\n' +
              '  • codex login       : sign in with ChatGPT account (recommended)\n' +
              '  • OPENAI_API_KEY    : environment variable with API key',
          },
          { kind: 'install', command: preferredInstallCommand(CODEX_INSTALL) },
          { kind: 'auth', command: 'codex login' },
          { kind: 'url', url: 'https://github.com/openai/codex' },
        ];
      },
      configNotes:
        'Requires the native `codex` binary, which @openai/codex-sdk drives.',
    },
  },
});
