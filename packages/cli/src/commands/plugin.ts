import { Effect, type FileSystem, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';

import { ToolCatalog, ToolRegistry } from '@texra-ai/worldline/plugins';
import {
  InstalledPlugins,
  PluginRequestError,
  type PluginEnv,
  type PluginListing,
  type PluginUpdate,
} from '@texra-ai/worldline/host';
import {
  formatResultCount,
  pluginSourceText,
  shortPluginId,
  type PluginTrustRequest,
} from '@texra-ai/worldline/schemas';

import type { PluginRow } from '@texra/shared/settingsView/settingsViewMessages';
import { installPluginsFrom } from '@texra/controllers/settingsView/settingsPluginCommands';
import {
  PLUGINS_PAGE,
  pluginRowName,
  pluginRowProblem,
  pluginRowState,
  pluginRowTrust,
  texraPluginName,
} from '@ui/copy/plugins';
import { formatPluginTrustSummary } from '../runtime/approval/approvalSummaries';

import {
  type CliContext,
  CliInvocation,
  CliUsageError,
} from '../runtime/platform/cliContext';
import { CliExitCode } from '../runtime/platform/exitCodes';
import {
  safeTerminalText,
  visibleControlText,
} from '../runtime/terminal/terminalText';
import { cliPlatform } from '../runtime/platform/initPlatform';
import {
  confirmCliQuestion,
  writeErrorStderr,
  writeTextStderr,
} from '../runtime/platform/logSinks';

import { boolFlag, cliCommand } from './_helpers/cliCommand';
import {
  cliResult,
  commandResult,
  emitCliResult,
} from '../runtime/platform/output';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

/**
 * A mistake in what the user asked (an unknown name, a taken name) exits 2;
 * a plugin or git failure, a declined trust prompt and a refused plugin with
 * LSP servers exit 1.
 */
function pluginExitCode(error: unknown): number {
  writeErrorStderr(error);
  return error instanceof CliUsageError || error instanceof PluginRequestError
    ? CliExitCode.Usage
    : CliExitCode.AgentError;
}

/**
 * Open the platform for its roots (the global state the record lives in and
 * the global storage the managed plugins live under), then run one plugin
 * operation, whose spawner git runs on.
 */
const withPluginEnv = Effect.fn('withPluginEnv')(function* <A, E>(
  operation: (
    env: PluginEnv & { readonly workspace: string | undefined },
  ) => Effect.Effect<
    A,
    E,
    ChildProcessSpawner | FileSystem.FileSystem | CliInvocation
  >,
) {
  return yield* operation((yield* cliPlatform).roots);
});

function formatPluginList(plugins: readonly PluginListing[]): string {
  if (plugins.length === 0) {
    return 'No plugins installed. Install one with `texra plugin install <source>`.';
  }
  // A plugin's version, source and the names it declares are its author's
  // text: printed as written, a control sequence in one would reach the
  // terminal.
  return safeTerminalText(
    plugins
      .map((plugin) => {
        // The words for a plugin's state are the Plugins page's and /plugins'.
        const row: PluginRow = { kind: 'installed', plugin };
        const trust = pluginRowTrust(row);
        const header = [
          `${pluginRowName(row)} (${pluginRowState(row)}${trust === null ? '' : `, ${trust}`})`,
          pluginSourceText(plugin),
        ]
          .filter(Boolean)
          .join('  ');
        const problem = pluginRowProblem(row);
        const lines =
          problem === null ? [header] : [header, `  problem: ${problem}`];
        if ('problem' in plugin) return lines.join('\n');
        const names = (kind: string, listed: readonly string[]) =>
          listed.length > 0 && `${kind} (${listed.join(', ')})`;
        const contents = [
          plugin.skillCount > 0 &&
            formatResultCount(plugin.skillCount, 'skill'),
          plugin.commandCount > 0 &&
            formatResultCount(plugin.commandCount, 'command'),
          plugin.agentCount > 0 &&
            formatResultCount(plugin.agentCount, 'agent'),
          names('programs', plugin.programs),
          names('MCP servers', plugin.mcpServers),
          plugin.hooks.length > 0 &&
            formatResultCount(plugin.hooks.length, 'hook'),
          plugin.native !== null &&
            `native code (${InstalledPlugins.describeNative(plugin.native.provides)})`,
        ].filter(Boolean);
        const unloaded = [...plugin.code, ...plugin.ignored];
        return [
          ...lines,
          `  contains: ${contents.join(', ') || 'nothing TeXRA loads'}`,
          ...(unloaded.length === 0
            ? []
            : [`  not loaded: ${unloaded.join(', ')}`]),
        ].join('\n');
      })
      .join('\n'),
  );
}

function formatPluginUpdate(update: PluginUpdate): string {
  if (update.fetched === undefined)
    return `${update.name}: reread (local plugin)`;
  const { from, to } = update.fetched;
  return from === to
    ? `${update.name}: already at ${shortPluginId(to)}`
    : `${update.name}: ${shortPluginId(from)} -> ${shortPluginId(to)}`;
}

/** Show what a plugin declares on stderr and ask to trust it, on stdin. An
 *  answer that is not yes, or no answer at all, declines; so does a run
 *  that takes no input (`--print`, CI, piped stdin), which
 *  shows the review and asks nothing. */
const askTrust = (context: CliContext) => (review: PluginTrustRequest) => {
  // The review reads as `texra run`'s prompt for the same request.
  writeTextStderr(visibleControlText(formatPluginTrustSummary(review)));
  if (context.mode !== 'interactive') {
    writeTextStderr(
      'Not asked: this run takes no input. Run the command in an interactive terminal to trust it.',
    );
    return Effect.succeed(false);
  }
  return confirmCliQuestion(PLUGINS_PAGE.trustQuestion(review), {
    default: false,
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        writeTextStderr(`No answer (${error.message}).`);
        return false;
      }),
    ),
  );
};

const NAME_ARG = Argument.String('name').pipe(
  Argument.withDescription(
    'Plugin name from `texra plugin list` or `texra plugin list --built-in`',
  ),
);

const pluginInstallCommand = cliCommand('install', {
  description:
    'Install a Claude Code or Codex plugin, disabled until you enable it',
  config: {
    source: Argument.String('source').pipe(
      Argument.withDescription(
        'github.com/<owner>/<repo>[@ref], a git URL, or a local plugin directory',
      ),
    ),
    ref: Flag.String('ref').pipe(
      Flag.withMetavar('ref'),
      Flag.withDescription('Branch, tag or commit to install from a git URL'),
      Flag.optional,
    ),
    plugin: Flag.String('plugin').pipe(
      Flag.withMetavar('name'),
      Flag.withDescription(
        'Plugin to install from a marketplace; may be repeated. Needed when the marketplace lists more than one',
      ),
      Flag.atLeast(0),
    ),
  },
  catchExitCode: pluginExitCode,
  run: (_, input) =>
    // A relative folder resolves in this directory, the CLI's project.
    withPluginEnv((env) =>
      installPluginsFrom(
        {
          source: input.source,
          plugins: input.plugin,
          ref: Option.getOrUndefined(input.ref),
        },
        env,
      ).pipe(
        // An install that added nothing lists nothing: no names means all.
        Effect.flatMap((added) =>
          added.length === 0
            ? Effect.succeed([])
            : InstalledPlugins.list(
                added.map(({ name }) => name),
                env,
              ),
        ),
        Effect.flatMap((installed) =>
          emitCliResult(
            cliResult(
              'plugin',
              installed,
              [
                PLUGINS_PAGE.added(
                  installed.map(({ name }) => name),
                  'with `texra plugin enable <name>`',
                ),
                ...(installed.length === 0
                  ? []
                  : [formatPluginList(installed)]),
              ].join('\n'),
            ),
          ),
        ),
      ),
    ),
});

/** The switches and declarations, even when a CLI is missing. Listing
 * them neither runs a probe nor starts an agent or an MCP server. */
const switches = Effect.gen(function* () {
  const disabled = yield* (yield* ToolCatalog).disabled;
  const registry = yield* ToolRegistry;
  return [...registry.entries.values()].flatMap((plugin) => {
    if (plugin.toggle === undefined) return [];
    const listing = {
      name: texraPluginName(plugin.id),
      enabled: !disabled.has(plugin.id),
      agents: Object.keys(plugin.externalAgents ?? {}),
      tools: (plugin.tools ?? []).map(({ definition }) => definition.name),
      externalTools: (plugin.externalTools ?? []).map(
        ({ definition }) => definition.name,
      ),
      programs: Object.keys(plugin.programs ?? {}),
    };
    const text = [
      `${listing.name} (${listing.enabled ? 'on' : 'off'})`,
      listing.agents.length && `  --agent ${listing.agents.join(', ')}`,
      listing.tools.length && `  tools  ${listing.tools.join(', ')}`,
      listing.externalTools.length &&
        `  MCP    ${listing.externalTools.join(', ')}`,
      listing.programs.length && `  programs  ${listing.programs.join(', ')}`,
    ]
      .filter(Boolean)
      .join('\n');
    return [{ id: plugin.id, listing, text }];
  });
});
const builtin = Effect.fn('plugin.builtin')(function* (name: string) {
  if (!name.includes(':')) return undefined;
  const all = yield* switches;
  const match = all.find(({ listing }) => listing.name === name);
  if (!match)
    return yield* new CliUsageError({
      message: `Choose a switchable plugin from ${all.map(({ listing }) => listing.name).join(', ')}.`,
    });
  return match;
});

const pluginListCommand = cliCommand('list', {
  description: 'List installed plugins or built-in switches',
  config: {
    builtIn: boolFlag(
      'built-in',
      'List built-in switches, agent names and tool declarations',
    ),
  },
  catchExitCode: pluginExitCode,
  run: Effect.fn('plugin.list')(function* (_, { builtIn }) {
    if (builtIn) {
      const all = yield* switches;
      return yield* emitCliResult(
        cliResult(
          'plugin',
          all.map(({ listing }) => listing),
          all.map(({ text }) => text).join('\n'),
        ),
      );
    }
    const plugins = yield* InstalledPlugins.list(
      [],
      (yield* cliPlatform).roots,
    );
    return yield* emitCliResult(
      cliResult('plugin', plugins, formatPluginList(plugins)),
    );
  }),
});

/** One plugin in full: its listing, each hook it runs, and every hook or
 *  event it configures that TeXRA does not run. */
const formatPluginShow = Effect.fn('formatPluginShow')(function* (
  plugin: PluginListing,
) {
  const listed = formatPluginList([plugin]);
  if ('problem' in plugin) return listed;
  const hooks = yield* Effect.forEach(
    plugin.hooks,
    InstalledPlugins.describeHook,
  );
  return [
    listed,
    plugin.hooks.length === 0 ? '  hooks: none' : '  hooks:',
    // A hook's command is the plugin's text, shown to be read: its control
    // characters are written out, as the trust review writes them.
    ...hooks.map((line) => `    ${visibleControlText(line)}`),
    ...(plugin.unsupportedHooks.length === 0
      ? []
      : [
          '  unsupported hooks (not run):',
          ...plugin.unsupportedHooks.map(
            (line) => `    ${visibleControlText(line)}`,
          ),
        ]),
  ].join('\n');
});

const pluginShowCommand = cliCommand('show', {
  description: 'Show one plugin, including its tools or installed hooks',
  config: { name: NAME_ARG },
  catchExitCode: pluginExitCode,
  run: Effect.fn('plugin.show')(function* (_, { name }) {
    const selected = yield* builtin(name);
    if (selected)
      return yield* emitCliResult(
        cliResult('plugin', selected.listing, selected.text),
      );
    const [plugin] = yield* InstalledPlugins.list(
      [name],
      (yield* cliPlatform).roots,
    );
    return yield* emitCliResult(
      cliResult('plugin', plugin, yield* formatPluginShow(plugin)),
    );
  }),
});

const pluginRemoveCommand = cliCommand('remove', {
  description: 'Remove an installed plugin',
  config: { name: NAME_ARG },
  catchExitCode: pluginExitCode,
  run: (_, input) =>
    withPluginEnv((env) =>
      InstalledPlugins.remove(input.name, env).pipe(
        Effect.flatMap((removed) => {
          const result = { removed: removed.name, path: removed.path };
          let text = `Removed ${removed.name}.`;
          if (removed.leftover)
            text = `${removed.name} was already uninstalled; removed leftover folder ${removed.path}.`;
          else if (removed.local)
            text = `Removed ${removed.name} (left your local folder ${removed.path} intact).`;
          return emitCliResult(commandResult('plugin remove', result, text));
        }),
      ),
    ),
});

/** The Plugins view's texra:<id> keys unambiguously name built-in
 * switches. A bare name still refers to an installed plugin and must pass
 * its trust review. */
const pluginSwitch = (action: 'enable' | 'disable') =>
  cliCommand(action, {
    description:
      action === 'enable'
        ? 'Enable a built-in (texra:<id>) or installed plugin, reviewing trust if needed'
        : 'Disable a built-in (texra:<id>) or installed plugin without removing it',
    config: { name: NAME_ARG },
    catchExitCode: pluginExitCode,
    run: Effect.fn('plugin.switch')(function* (context, { name }) {
      const enable = action === 'enable';
      const { roots } = yield* cliPlatform;
      const selected = yield* builtin(name);
      if (selected) {
        yield* (yield* ToolCatalog).setEnabled(selected.id, enable);
      } else if (enable) {
        const outcome = yield* InstalledPlugins.enable(
          name,
          roots,
          askTrust(context),
        );
        if (outcome !== 'enabled') {
          yield* emitCliResult(
            commandResult(
              'plugin enable',
              { name, enabled: false },
              PLUGINS_PAGE.declined(name),
            ),
          );
          return CliExitCode.AgentError;
        }
      } else yield* InstalledPlugins.disable(name, roots);
      yield* emitCliResult(
        commandResult(
          `plugin ${action}`,
          { name, enabled: enable },
          `${enable ? 'Enabled' : 'Disabled'} ${name}.`,
        ),
      );
      return CliExitCode.Success;
    }),
  });

const pluginUpdateCommand = cliCommand('update', {
  description:
    'Fetch the latest commit of installed plugins and reread their manifests',
  config: {
    name: Argument.String('name').pipe(
      Argument.withDescription('Plugin to update (default: all)'),
      Argument.optional,
    ),
  },
  catchExitCode: pluginExitCode,
  run: (_, input) =>
    withPluginEnv((env) =>
      InstalledPlugins.update(Option.toArray(input.name), env).pipe(
        Effect.flatMap((updates) =>
          emitCliResult({
            json: updates,
            ndjson: {
              kind: 'result',
              result: { command: 'plugin update', updates },
            },
            text:
              updates.length === 0
                ? 'No plugins installed.'
                : safeTerminalText(updates.map(formatPluginUpdate).join('\n')),
          }),
        ),
      ),
    ),
});

const EXAMPLES: readonly (readonly [string, string])[] = [
  ['texra plugin list --built-in', 'list switches and agent names'],
  ['texra plugin show texra:bot', 'see which tools Bot shares over MCP'],
  ['texra plugin enable texra:codex', 'enable a built-in coding agent'],
  [
    'texra plugin install github.com/LionSR/AgenticPublicationProtocol',
    'install from GitHub, pinned to the fetched commit',
  ],
  ['texra plugin install ./my-plugin', 'use a local plugin in place'],
  [
    'texra plugin install github.com/o/market --plugin paper',
    'install one plugin a marketplace lists',
  ],
  [
    'texra plugin show paper-protocol',
    'list its hooks, and what TeXRA does not run',
  ],
  [
    'texra plugin enable paper-protocol',
    'review what it declares, trust it, and enable it',
  ],
  ['texra plugin update', 'refetch every installed plugin'],
  [
    'texra plugin disable paper-protocol',
    'disable a plugin without removing it',
  ],
];

export const pluginCommand = Command.make('plugin').pipe(
  Command.withDescription(
    'Manage built-in integrations and installed Claude Code and Codex plugins',
  ),
  Command.withSubcommands([
    pluginInstallCommand,
    pluginListCommand,
    pluginShowCommand,
    pluginRemoveCommand,
    pluginUpdateCommand,
    pluginSwitch('enable'),
    pluginSwitch('disable'),
  ]),
  Command.withExamples(
    EXAMPLES.map(([command, description]) => ({ command, description })),
  ),
);
