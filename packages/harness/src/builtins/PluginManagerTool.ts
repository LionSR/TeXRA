/**
 * The `plugin_manager` tool: a run's admin rights over what it loads. It
 * lists, installs, enables, disables and removes installed plugins through
 * the same operations the hosts' plugin commands call (`InstalledPlugins`),
 * so a plugin the agent enables is recorded and loaded exactly as one a
 * person enables. Each change reaches the run at its next step, but a native
 * module's, which loads once per process, at the next process start; a call
 * already running keeps the version its step pinned.
 */
// Third-party imports
import { Array as Arr, Duration, Effect, Result, Schema } from 'effect';

// Local imports
import { InstalledPlugins } from '@common/plugins/installedPlugins';
import {
  describeProvides,
  NATIVE_ENTRY_FILE,
} from '@common/plugins/nativeEntry';
import {
  installedPluginId,
  type PluginListing,
} from '@common/plugins/pluginLoad';
import { ToolError } from '@shared/schemas';
import { defineTool } from '@tools/core/definition';
import { executed } from '@tools/core/result';
import { ToolContext } from '@tools/core/ToolTypes';
import { nullishWithDefault } from '@tools/core/inputSchema';
import { THIRD_PARTY_CALL_TIMEOUT } from '@tools/thirdPartyTool';
import { ToolRegistry, type ToolTable } from '@tools/toolTable';
import { formatResultCount } from '@utils/text/stringUtils';

const NameSchema = Schema.NonEmptyString.annotate({
  description: 'Name of the installed plugin, as returned by `list`.',
});

const PluginManagerInputSchema = Schema.Union([
  Schema.Struct({
    command: nullishWithDefault(
      Schema.Literal('list'),
      'list',
      'Answer every installed plugin. Default command.',
    ),
  }),
  Schema.Struct({
    command: Schema.Literal('install').annotate({
      description: 'Install a plugin and load it.',
    }),
    source: Schema.NonEmptyString.annotate({
      description:
        'A plugin folder (relative to your working directory), a git URL, or github.com/<owner>/<repo>[@ref].',
    }),
  }),
  Schema.Struct({
    command: Schema.Literal('enable').annotate({
      description: 'Load an installed plugin that is disabled.',
    }),
    name: NameSchema,
  }),
  Schema.Struct({
    command: Schema.Literal('disable').annotate({
      description: 'Stop loading a plugin while keeping it installed.',
    }),
    name: NameSchema,
  }),
  Schema.Struct({
    command: Schema.Literal('remove').annotate({
      description: 'Forget a plugin.',
    }),
    name: NameSchema,
  }),
]);
type PluginManagerInput = typeof PluginManagerInputSchema.Type;

/** Whether this process loaded `plugin`'s native module (`table` holds
 *  what it loaded at its start), and whether that is the one on disk now:
 *  a change loads at the next process start. */
const nativeState = (
  plugin: Exclude<PluginListing, { readonly problem: string }>,
  table: ToolTable,
): string[] => {
  if (plugin.native === null) return [];
  const id = installedPluginId(plugin.name);
  const loaded = table.natives.find((native) => native.plugin.id === id);
  const now = plugin.enabled ? plugin.revision : undefined;
  if (loaded === undefined)
    return now === undefined
      ? []
      : [
          "  native module: not loaded in this process (it loads at the next start; if it was enabled when this one started, your step's warnings say why it did not)",
        ];
  return [
    loaded.digest === now
      ? '  native module: loaded'
      : '  native module: the one loaded when this process started runs until it restarts; the plugin as it is now loads at the next start',
  ];
};

/** One plugin as a listing answers it, with what the step's table runs of
 *  its native module; one that cannot be read says why, and nothing else. */
const listingLine = (plugin: PluginListing, table: ToolTable): string => {
  const name = `- ${plugin.name}${plugin.version ? ` ${plugin.version}` : ''}`;
  const enabled = plugin.enabled ? 'enabled' : 'disabled';
  if ('problem' in plugin)
    return `${name} (${enabled}): cannot be read: ${plugin.problem}`;
  const carries = [
    `skills ${plugin.skillCount}`,
    `agents ${plugin.agentCount}`,
    `programs ${plugin.programs.join(', ') || 'none'}`,
    `MCP servers ${plugin.mcpServers.join(', ') || 'none'}`,
    `hooks ${plugin.hooks.length}`,
    `native module ${plugin.native === null ? 'none' : describeProvides(plugin.native.provides)}`,
  ].join('; ');
  return [
    `${name} (${enabled}): ${carries}`,
    ...(plugin.code.length === 0
      ? []
      : [
          `  cannot be enabled: it ships ${plugin.code.join(', ')}, which this build does not run`,
        ]),
    ...nativeState(plugin, table),
  ].join('\n');
};

/** What a change answers: what happened, and when it reaches the run. */
const NEXT_STEP =
  'It takes effect from your next step; a native module, if it has one, loads or stops at the next start of this process.';

const runPluginManager = Effect.fn('plugin_manager.call')(function* (
  input: PluginManagerInput,
) {
  const { env } = yield* ToolContext;
  const { globalStorage } = env.roots;
  const fail = (error: { readonly message: string }) =>
    new ToolError(error.message);
  switch (input.command) {
    case 'list': {
      const plugins = yield* InstalledPlugins.list([]);
      const table = yield* ToolRegistry;
      return executed(
        plugins.length === 0
          ? 'No plugin is installed.'
          : [
              'Installed plugins:',
              ...plugins.map((plugin) => listingLine(plugin, table)),
            ].join('\n'),
        `Listed ${formatResultCount(plugins.length, 'plugin')}`,
      );
    }
    case 'install': {
      const added = yield* InstalledPlugins.install(
        { source: input.source, plugins: [], cwd: env.cwd },
        globalStorage,
      ).pipe(Effect.mapError(fail));
      const [off, on] = Arr.partition(added, (plugin) =>
        plugin.enabled ? Result.succeed(plugin.name) : Result.fail(plugin.name),
      );
      return executed(
        [
          ...(on.length === 0
            ? []
            : [`Installed ${on.join(', ')}. ${NEXT_STEP}`]),
          ...(off.length === 0
            ? []
            : [
                `Installed ${off.join(', ')}, disabled: this build cannot run it. \`list\` says why.`,
              ]),
        ].join('\n') || 'Nothing was installed: the source lists no plugins.',
        `Installed ${formatResultCount(added.length, 'plugin')}`,
      );
    }
    case 'enable':
      yield* InstalledPlugins.enable(input.name).pipe(Effect.mapError(fail));
      return executed(
        `Enabled ${input.name}. ${NEXT_STEP}`,
        `Enabled ${input.name}`,
      );
    case 'disable':
      yield* InstalledPlugins.disable(input.name).pipe(Effect.mapError(fail));
      return executed(
        `Disabled ${input.name}; it stays installed. ${NEXT_STEP}`,
        `Disabled ${input.name}`,
      );
    case 'remove': {
      const removed = yield* InstalledPlugins.remove(
        input.name,
        globalStorage,
      ).pipe(Effect.mapError(fail));
      return executed(
        `Removed ${removed.name}${removed.local ? `; its folder ${removed.path} is left in place` : ''}. ${NEXT_STEP}`,
        `Removed ${removed.name}`,
      );
    }
  }
});

/** The `plugin_manager` tool. */
export const PluginManagerTool = defineTool({
  name: 'plugin_manager',
  description: `Manage the plugins you load: list them, install one, and enable, disable or remove one. A plugin is a folder that can carry skills, agents, programs, MCP servers, hooks, and a native module: \`${NATIVE_ENTRY_FILE}\` at its root, which runs inside this process and adds tools, services and a section of your instructions. Each call of a native module's tool is stopped after ${Duration.toSeconds(THIRD_PARTY_CALL_TIMEOUT)} seconds; a call that fails ends alone, its error naming the plugin.

Commands:
- \`list\` (the default) answers every installed plugin: whether it is enabled and what it carries. A plugin that cannot be read is listed with why, and nothing else.
- \`install\` takes \`source\`: a plugin folder, a git URL, or github.com/<owner>/<repo>[@ref]. The plugin is enabled at once and its code runs as the user, so install only what the user asked for.
- \`enable\` takes \`name\`: a disabled plugin loads again. A plugin that is on loads as it is, later edits to it included.
- \`disable\` takes \`name\`: it stays installed and loads nothing.
- \`remove\` takes \`name\`: it is forgotten.

A change reaches you at your next step (your next request to the model): its skills, programs and MCP servers' tools are offered, or withdrawn, then. A native module loads once, when this process first reads its plugins, as it was then: installing, enabling, disabling, removing or editing one reaches you after the process restarts, and one that does not load is withheld with its reason, which your steps' warnings give. A call a stopped run left unfinished is not run again when the run resumes: it ends with its outcome unknown. \`list\` says whether the native module loaded is the one on disk now.`,
  schema: PluginManagerInputSchema,
  execute: runPluginManager,
});
