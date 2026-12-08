/**
 * The Plugins page's installed-plugin actions, over the one install record
 * `texra plugin` shares (`@common/plugins`): install from a GitHub URL, a
 * repository URL or a folder the host asks for, enable (showing what the
 * plugin declares in a host dialog and recording the trust the user gives),
 * disable, update and remove; and opening the user's `mcp.json`, which the
 * page lists read-only. Each change repaints the page; a run picks the
 * change up at its next step, which reads the install record itself.
 */
// Third-party imports
import { Effect, FileSystem, Result } from 'effect';

// Local imports - agent runtime
import {
  InstalledPlugins,
  mcpConfigPathOf,
  PluginRequestError,
  type PluginEnv,
} from '@texra-ai/worldline/host';
import type { PluginTrustRequest } from '@texra-ai/worldline/schemas';
import { homeDirectory, pathExists } from '@texra-ai/worldline/node';
import type { PluginActionMessage } from '@texra/shared/settingsView/pluginMessages';
import { PLUGINS_PAGE } from '@ui/copy/plugins';
import { pluginTrustLines } from '@ui/copy/requestCards';

// Local imports - this module's neighbours
import type {
  SettingsHostBindings,
  SettingsPresentation,
} from './settingsHostBindings';

/** The installed-plugin case of the settings body. */
export function settingsPluginCommands(ports: {
  readonly roots: PluginEnv & {
    readonly workspace: string | undefined;
    readonly storageRoot: string;
  };
  readonly bindings: SettingsHostBindings;
  readonly present: SettingsPresentation;
}) {
  const { roots, bindings, present } = ports;

  const confirmTrust = (review: PluginTrustRequest) =>
    bindings.dialogs.confirm({
      message: PLUGINS_PAGE.trustQuestion(review),
      action: PLUGINS_PAGE.trustAction,
      detail: pluginTrustLines(review).join('\n'),
    });

  const install = Effect.gen(function* () {
    const source = (yield* bindings.dialogs.input({
      prompt: PLUGINS_PAGE.addPrompt,
      placeholder: PLUGINS_PAGE.addPlaceholder,
    }))?.trim();
    if (!source) return;
    // A relative source with no folder open resolves under home, or the
    // process's directory where none resolves (logged by `homeDirectory`).
    const origin = InstalledPlugins.origin(
      source,
      roots.workspace ?? (yield* homeDirectory) ?? process.cwd(),
      undefined,
    );
    if (Result.isFailure(origin)) return yield* origin.failure;
    const added = yield* InstalledPlugins.install(origin.success, [], roots);
    yield* present.notice(PLUGINS_PAGE.added(added.map(({ name }) => name)));
  });

  /** The file is the one editor of the servers: a missing one is named,
   *  never created, so the page is no second writer of it. */
  const openMcpConfig = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const mcpConfigPath = mcpConfigPathOf(roots.storageRoot);
    if (yield* pathExists(fs, mcpConfigPath))
      return yield* bindings.openPath(mcpConfigPath);
    yield* present.notice(PLUGINS_PAGE.noMcpConfig(mcpConfigPath));
  });

  const act = (
    message: PluginActionMessage & {
      readonly action: Exclude<PluginActionMessage['action'], 'openMcpConfig'>;
    },
  ) => {
    if (message.action === 'install') return install;
    const { name } = message;
    if (name === undefined)
      return Effect.fail(
        new PluginRequestError({
          message: `No plugin specified for "${message.action}".`,
        }),
      );
    switch (message.action) {
      case 'enable':
        return Effect.flatMap(
          InstalledPlugins.enable(name, roots, confirmTrust),
          (outcome) =>
            outcome === 'declined'
              ? present.notice(PLUGINS_PAGE.declined(name))
              : Effect.void,
        );
      case 'disable':
        return InstalledPlugins.disable(name, roots);
      case 'update':
        return InstalledPlugins.update([name], roots);
      case 'remove':
        return InstalledPlugins.remove(name, roots);
    }
  };

  return {
    handlers: {
      pluginAction: (message: PluginActionMessage) =>
        message.action === 'openMcpConfig'
          ? present.reported(PLUGINS_PAGE.mcpOpenFailed, openMcpConfig)
          : present
              .reported(
                PLUGINS_PAGE.actionFailed(message.action),
                act({ ...message, action: message.action }),
              )
              // A run reads the install record at its next step on its own;
              // only the page repaints.
              .pipe(Effect.andThen(present.changed('plugins'))),
    },
  };
}
