/**
 * The Plugins page's installed-plugin actions, over the one install record
 * `texra plugin` shares (`@common/plugins`): install from a GitHub URL, a
 * repository URL or a folder the host asks for (the install `/plugins add`
 * and `texra plugin install` run too), enable,
 * disable, update and remove; and opening the user's `mcp.json`, which the
 * page lists read-only. Each change repaints the page. A run reads the
 * install record at its next step. Native modules already loaded stay
 * in use until their process exits.
 */
// Third-party imports
import { Effect, FileSystem } from 'effect';

// Local imports - agent runtime
import {
  InstalledPlugins,
  mcpConfigPathOf,
  type PluginInstall,
  type ProcessServices,
} from '@texra-ai/worldline/host';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import { pathExists } from '@texra-ai/worldline/node';
import { windowWorkingDirectory } from '@texra/controllers/session/openProjectSession';
import type { PluginAction } from '@texra/shared/settingsView/settingsViewMessages';
import { PLUGINS_PAGE } from '@ui/copy/plugins';

// Local imports - this module's neighbours
import type {
  SettingsHostBindings,
  SettingsPresentation,
  SettingsProcedures,
} from './settingsHostBindings';

const PLUGIN_PICK = /\s+--plugin\s+(\S+)$/;

/**
 * Read an install as a person types it, in the settings prompt or after
 * `/plugins add`: the source is the rest of the line, so a folder may hold
 * spaces, and each trailing `--plugin <name>` picks a plugin of a
 * marketplace. `undefined` for an empty source.
 */
export function parsePluginInstall(
  text: string,
): Omit<PluginInstall, 'cwd'> | undefined {
  let source = text.trim();
  const plugins: string[] = [];
  for (
    let pick = PLUGIN_PICK.exec(source);
    pick !== null;
    pick = PLUGIN_PICK.exec(source)
  ) {
    plugins.unshift(pick[1] ?? '');
    source = source.slice(0, pick.index).trimEnd();
  }
  return source === '' ? undefined : { source, plugins };
}

/**
 * Install what `request` names, switched on: the one install every host runs. A relative folder resolves
 * where the window works (`windowWorkingDirectory`): the project's folder,
 * which is the terminal's directory in `texra`, or home with no folder
 * open.
 */
export const installPluginsFrom = Effect.fn('installPluginsFrom')(function* (
  request: Omit<PluginInstall, 'cwd'>,
  roots: Pick<WorkspaceRoots, 'workspace' | 'globalStorage'>,
) {
  return yield* InstalledPlugins.install(
    { ...request, cwd: yield* windowWorkingDirectory(roots.workspace) },
    roots.globalStorage,
  );
});

/** The installed-plugin case of the settings body. */
export function settingsPluginCommands(ports: {
  readonly roots: Pick<
    WorkspaceRoots,
    'workspace' | 'storageRoot' | 'globalStorage'
  >;
  readonly bindings: SettingsHostBindings;
  readonly present: SettingsPresentation;
}) {
  const { roots, bindings, present } = ports;

  const install = Effect.gen(function* () {
    const request = parsePluginInstall(
      (yield* bindings.dialogs.input({
        prompt: PLUGINS_PAGE.addPrompt,
        placeholder: PLUGINS_PAGE.addPlaceholder,
      })) ?? '',
    );
    if (request === undefined) return;
    const added = yield* installPluginsFrom(request, roots);
    yield* present.notice(PLUGINS_PAGE.added(added));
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

  const change = (action: PluginAction, name: string) => {
    switch (action) {
      case 'enable':
        return InstalledPlugins.enable(name);
      case 'disable':
        return InstalledPlugins.disable(name);
      case 'update':
        return InstalledPlugins.update([name], roots.globalStorage);
      case 'remove':
        return InstalledPlugins.remove(name, roots.globalStorage);
    }
  };

  const reportedChange = <E>(
    action: PluginAction | 'install',
    work: Effect.Effect<void, E, ProcessServices>,
  ) =>
    present.run(
      Effect.andThen(
        present.reported(PLUGINS_PAGE.actionFailed(action), work),
        present.changed('plugins'),
      ),
    );

  return {
    installPlugin: () => reportedChange('install', install),
    changePlugin: ({ action, name }) =>
      reportedChange(action, change(action, name)),
    openMcpConfig: () =>
      present.run(present.reported(PLUGINS_PAGE.mcpOpenFailed, openMcpConfig)),
  } satisfies Partial<SettingsProcedures>;
}
