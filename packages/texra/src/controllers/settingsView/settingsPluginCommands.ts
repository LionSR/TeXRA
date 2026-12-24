/**
 * The Plugins page's installed-plugin actions, over the one install record
 * `texra plugin` shares (`@common/plugins`): install from a GitHub URL, a
 * repository URL or a folder the host asks for (the install `/plugins add`
 * and `texra plugin install` run too), enable (showing what the
 * plugin declares in a host dialog and recording the trust the user gives),
 * disable, update and remove; and opening the user's `mcp.json`, which the
 * page lists read-only. Each change repaints the page. A run reads the
 * install record at its next step. Native modules already loaded stay
 * in use until their process exits.
 */
// Third-party imports
import { Effect, FileSystem, Result } from 'effect';

// Local imports - agent runtime
import {
  InstalledPlugins,
  mcpConfigPathOf,
  type ProcessServices,
} from '@texra-ai/worldline/host';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type { PluginTrustRequest } from '@texra-ai/worldline/schemas';
import { pathExists } from '@texra-ai/worldline/node';
import { windowWorkingDirectory } from '@texra/controllers/session/openProjectSession';
import type { PluginAction } from '@texra/shared/settingsView/settingsViewMessages';
import { PLUGINS_PAGE } from '@ui/copy/plugins';
import { pluginTrustLines } from '@ui/copy/requestCards';

// Local imports - this module's neighbours
import type {
  SettingsHostBindings,
  SettingsPresentation,
  SettingsProcedures,
} from './settingsHostBindings';

/** What a person asks to install: a source, the plugins to take from a
 *  marketplace (none: its one plugin), and a git ref given apart from the
 *  source (`texra plugin install --ref`). */
interface PluginInstall {
  readonly source: string;
  readonly plugins: readonly string[];
  readonly ref?: string | undefined;
}

const PLUGIN_PICK = /\s+--plugin\s+(\S+)$/;

/**
 * Read an install as a person types it, in the settings prompt or after
 * `/plugins add`: the source is the rest of the line, so a folder may hold
 * spaces, and each trailing `--plugin <name>` picks a plugin of a
 * marketplace. `undefined` for an empty source.
 */
export function parsePluginInstall(text: string): PluginInstall | undefined {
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
 * Install what `request` names, recorded off until it is switched on and
 * trusted: the one install every host runs. A relative folder resolves
 * where the window works (`windowWorkingDirectory`): the project's folder,
 * which is the terminal's directory in `texra`, or home with no folder
 * open.
 */
export const installPluginsFrom = Effect.fn('installPluginsFrom')(function* (
  request: PluginInstall,
  roots: Pick<WorkspaceRoots, 'workspace' | 'globalStorage'>,
) {
  const origin = InstalledPlugins.origin(
    request.source,
    yield* windowWorkingDirectory(roots.workspace),
    request.ref,
  );
  if (Result.isFailure(origin)) return yield* origin.failure;
  return yield* InstalledPlugins.install(
    origin.success,
    request.plugins,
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

  const confirmTrust = (review: PluginTrustRequest) =>
    bindings.dialogs.confirm({
      message: PLUGINS_PAGE.trustQuestion(review),
      action: PLUGINS_PAGE.trustAction,
      detail: pluginTrustLines(review).join('\n'),
    });

  const install = Effect.gen(function* () {
    const request = parsePluginInstall(
      (yield* bindings.dialogs.input({
        prompt: PLUGINS_PAGE.addPrompt,
        placeholder: PLUGINS_PAGE.addPlaceholder,
      })) ?? '',
    );
    if (request === undefined) return;
    const added = yield* installPluginsFrom(request, roots);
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

  const change = (action: PluginAction, name: string) => {
    switch (action) {
      case 'enable':
        return Effect.flatMap(
          InstalledPlugins.enable(name, confirmTrust),
          (outcome) =>
            outcome === 'declined'
              ? present.notice(PLUGINS_PAGE.declined(name))
              : Effect.void,
        );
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
