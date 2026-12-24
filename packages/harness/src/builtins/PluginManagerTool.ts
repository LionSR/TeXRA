/**
 * The `plugin_manager` tool: a run's admin rights over what it loads. It
 * lists, installs, enables, disables and removes installed plugins through
 * the same operations the hosts' plugin commands call (`InstalledPlugins`),
 * so a plugin the agent enables is recorded, trusted and loaded exactly as
 * one a person enables. Enabling asks the person to trust the plugin as it
 * is now, showing the same review (`PluginTrustRequest`): that approval is the
 * trust record for the plugin's digest, so each version is asked about
 * once. A disable or a removal asks too; a listing or an install, which
 * records the plugin disabled and runs nothing of it, does not. Each change
 * reaches the run at its next step, but a native module's, which loads once
 * per process, at the next process start; a call already running keeps the
 * version its step pinned.
 */
// Third-party imports
import { Duration, Effect, Result, Schema } from 'effect';

// Local imports
import { InstalledPlugins } from '@common/plugins/installedPlugins';
import {
  describeProvides,
  NATIVE_ENTRY_FILE,
} from '@common/plugins/nativeEntry';
import {
  enableAsRead,
  installedPluginId,
  readRecordedPlugin,
  type PluginListing,
} from '@common/plugins/pluginTrust';
import { callApproval } from '@agent/runtime/loop/toolGuard';
import { requestApproval } from '@agent/runtime/requests';
import { inRunSession, type RunToolCall } from '@agent/runtime/RunCall';
import { declineResult } from '@tools/core/declineCopy';
import {
  toJsonValue,
  ToolError,
  type PluginTrustRequest,
  type ToolResult,
} from '@shared/schemas';
import { defineTool } from '@tools/core/definition';
import { executed } from '@tools/core/result';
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
      description: 'Install a plugin, disabled.',
    }),
    source: Schema.NonEmptyString.annotate({
      description:
        'A plugin folder (relative to your working directory), a git URL, or github.com/<owner>/<repo>[@ref].',
    }),
  }),
  Schema.Struct({
    command: Schema.Literal('enable').annotate({
      description: 'Ask the user to trust a plugin, and load it.',
    }),
    name: NameSchema,
  }),
  Schema.Struct({
    command: Schema.Literal('disable').annotate({
      description:
        'Stop loading a plugin while keeping it installed and trusted.',
    }),
    name: NameSchema,
  }),
  Schema.Struct({
    command: Schema.Literal('remove').annotate({
      description: 'Forget a plugin and the trust given to it.',
    }),
    name: NameSchema,
  }),
]);
type PluginManagerInput = typeof PluginManagerInputSchema.Type;

/** Whether this process loaded `plugin`'s native module (`table` holds
 *  what it loaded at its start), and whether that is the one trusted now:
 *  a change loads at the next process start. */
const nativeState = (
  plugin: Exclude<PluginListing, { readonly problem: string }>,
  table: ToolTable,
): string[] => {
  if (plugin.native === null) return [];
  const id = installedPluginId(plugin.name);
  const loaded = table.natives.find((native) => native.plugin.id === id);
  const trustedNow =
    plugin.enabled && plugin.trusted ? plugin.trust?.digest : undefined;
  if (loaded === undefined)
    return trustedNow === undefined
      ? []
      : [
          "  native module: not loaded in this process (it loads at the next start; if it was trusted when this one started, your step's warnings say why it did not)",
        ];
  return [
    loaded.digest === trustedNow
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
  const trust = plugin.trusted ? 'trusted as it is' : 'not trusted as it is';
  const carries = [
    `skills ${plugin.skillCount}`,
    `agents ${plugin.agentCount}`,
    `programs ${plugin.programs.join(', ') || 'none'}`,
    `MCP servers ${plugin.mcpServers.join(', ') || 'none'}`,
    `hooks ${plugin.hooks.length}`,
    `native module ${plugin.native === null ? 'none' : describeProvides(plugin.native.provides)}`,
  ].join('; ');
  return [
    `${name} (${enabled}, ${trust}): ${carries}`,
    ...(plugin.code.length === 0
      ? []
      : [
          `  cannot be enabled: it ships ${plugin.code.join(', ')}, which this build does not run`,
        ]),
    ...nativeState(plugin, table),
  ].join('\n');
};

/** Ask to trust what `review` shows: `undefined` once approved, else the
 *  result that replaces the call's. A plugin carrying native code always
 *  needs a person's own answer. */
const askTrust = Effect.fn('plugin_manager.askTrust')(function* (
  call: RunToolCall,
  review: PluginTrustRequest,
) {
  const decision = yield* requestApproval(call, {
    kind: 'pluginTrust',
    data: review,
  });
  if (review.native && decision.action === 'deny')
    return yield* new ToolError(
      `Trusting the native module of ${review.plugin} takes the user's own answer, and this run cannot ask them: ${decision.reason.replace(/\.$/, '')}. The user must enable ${review.plugin} themselves, outside this run.`,
    );
  if (decision.action === 'approve') return undefined;
  return declineResult('Plugin change', decision, {
    rejected: `User rejected plugin change: ${review.plugin}`,
    target: review.plugin,
  });
});

/** What a change answers: what happened, and when it reaches the run. */
const NEXT_STEP =
  'It takes effect from your next step; a native module, if it has one, loads or stops at the next start of this process.';

const PLUGIN_MANAGER_TOOL_NAME = 'plugin_manager';

/** Whether the command asks the person itself. */
const asksInBody = ({ command }: PluginManagerInput) =>
  command === 'enable' || command === 'disable' || command === 'remove';

const runPluginManager = Effect.fn('plugin_manager.call')(function* (
  call: RunToolCall,
  input: PluginManagerInput,
) {
  const { roots } = call.env;
  const fail = (error: { readonly message: string }) =>
    new ToolError(error.message);
  const askAboutCall = callApproval(call.runId, call.hook, {
    kind: 'toolCall',
    data: { tool: PLUGIN_MANAGER_TOOL_NAME, input: toJsonValue(input) },
  });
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
      const origin = InstalledPlugins.origin(
        input.source,
        call.env.cwd,
        undefined,
      );
      if (Result.isFailure(origin)) return yield* fail(origin.failure);
      const added = yield* InstalledPlugins.install(
        origin.success,
        [],
        roots.globalStorage,
      ).pipe(Effect.mapError(fail));
      const names = added.map(({ name }) => name).join(', ');
      return executed(
        `Installed ${names}, disabled. \`enable\` asks the user to trust it and loads it.`,
        `Installed ${names}`,
      );
    }
    case 'enable': {
      const now = yield* readRecordedPlugin(input.name).pipe(
        Effect.catchTags({ PluginError: fail, PluginRequestError: fail }),
      );
      // Native code a person trusted and then disabled is loaded again
      // only on a person's own answer, as it was first trusted: a run's
      // policy or grants never turn it back on, so the enable takes it as
      // not trusted and asks.
      const asRead =
        now.plugin.native !== null && !now.record.enabled
          ? { ...now, trusted: false }
          : now;
      // The trust question answers a hook that asked. A plugin trusted as it
      // is opens none.
      if (asRead.trusted && call.hook === 'ask') {
        const rejected = yield* askAboutCall;
        if (rejected !== undefined) return rejected;
      }
      const shown: string[] = [];
      let declined: ToolResult | undefined;
      yield* enableAsRead(asRead, (review) => {
        shown.push(...review.review);
        return askTrust(call, review).pipe(
          Effect.map((result) => {
            declined = result;
            return result === undefined;
          }),
        );
      }).pipe(
        Effect.catchTags({ PluginError: fail, PluginRequestError: fail }),
      );
      if (declined !== undefined) return declined;
      return executed(
        [
          `Enabled ${input.name}. ${NEXT_STEP}`,
          ...(shown.length === 0
            ? ['It was trusted as it is already.']
            : ['What the user trusted:', ...shown.map((line) => `  ${line}`)]),
        ].join('\n'),
        `Enabled ${input.name}`,
      );
    }
    case 'disable': {
      const rejected = yield* askAboutCall;
      if (rejected !== undefined) return rejected;
      yield* InstalledPlugins.disable(input.name).pipe(Effect.mapError(fail));
      return executed(
        `Disabled ${input.name}; it stays installed and trusted. ${NEXT_STEP}`,
        `Disabled ${input.name}`,
      );
    }
    case 'remove': {
      const rejected = yield* askAboutCall;
      if (rejected !== undefined) return rejected;
      const removed = yield* InstalledPlugins.remove(
        input.name,
        roots.globalStorage,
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
  name: PLUGIN_MANAGER_TOOL_NAME,
  // A listing and an install ask nothing.
  requiresApproval: { inBody: asksInBody },
  description: `Manage the plugins you load: list them, install one, and enable, disable or remove one. A plugin is a folder that can carry skills, agents, programs, MCP servers, hooks, and a native module: \`${NATIVE_ENTRY_FILE}\` at its root, which runs inside this process and adds tools, services and a section of your instructions. Each call of a native module's tool asks under the approval policy, as an MCP server's tool does, whatever the tool declares, and is stopped after ${Duration.toSeconds(THIRD_PARTY_CALL_TIMEOUT)} seconds; a call that fails ends alone, its error naming the plugin.

Commands:
- \`list\` (the default) answers every installed plugin: whether it is enabled, whether it is trusted as it is now, and what it carries. A plugin that cannot be read is listed with why, and nothing else.
- \`install\` takes \`source\`: a plugin folder, a git URL, or github.com/<owner>/<repo>[@ref]. It records the plugin disabled; nothing in it runs.
- \`enable\` takes \`name\`. Unless the user already trusts the plugin as it is, they are shown what it carries and asked to trust it; once they do, it loads. Any later edit to it withdraws it until it is enabled and trusted again. Enabling a plugin with a native module always asks the user, whatever the approval policy, even one they trusted before and disabled; where no user can be asked, it fails and the user enables it themselves.
- \`disable\` takes \`name\`: it stays installed and trusted, and loads nothing. The user is asked first.
- \`remove\` takes \`name\`: it is forgotten with its trust. The user is asked first.

A change reaches you at your next step (your next request to the model): its skills, programs and MCP servers' tools are offered, or withdrawn, then. A native module loads once, when this process first reads its plugins, as it was trusted then: enabling, disabling, removing or editing one reaches you after the process restarts, and one that does not load is withheld with its reason, which your steps' warnings give. A call a stopped run left unfinished is not run again when the run resumes: it ends with its outcome unknown. \`list\` says whether the native module loaded is the one trusted now.`,
  schema: PluginManagerInputSchema,
  execute: (input: PluginManagerInput) =>
    inRunSession((call) => runPluginManager(call, input)),
});
