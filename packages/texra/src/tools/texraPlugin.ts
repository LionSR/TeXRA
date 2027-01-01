/**
 * A plugin of TeXRA's list: what a harness plugin contributes to a run, and
 * beside it how the app shows it. `texraPlugin` builds every one.
 */
// Local imports - harness
import {
  definePlugin,
  type Plugin,
  type PluginDefinition,
} from '@texra-ai/worldline/plugins';

// Local imports
import type { ToolInstallAction } from '@texra/shared/settingsView/settingsViewMessages';
import type { InstallCommands } from '@texra/tools/agentCli/availabilityProbes';

/** How a user gets a probed plugin's dependency installed and signed in. */
interface ToolPluginSetup {
  /** The steps the card offers, in order. An install step names its command
   *  for each platform; the page that shows the card picks this machine's. */
  readonly actions: readonly (
    | Exclude<ToolInstallAction, { kind: 'install' }>
    | { readonly kind: 'install'; readonly commands: InstallCommands }
  )[];
  readonly configNotes: string;
}

/** How the settings view's Plugins page and the CLI's `/plugins` show a
 *  plugin. */
export interface PluginCard {
  readonly name: string;
  readonly description: string;
  /** Install and sign-in copy and actions; only a probed plugin's card
   *  shows them. */
  readonly setup?: ToolPluginSetup;
}

/** How the app shows a plugin. */
interface PluginDisplay {
  /** A plugin without one is listed on no dashboard. */
  readonly dashboard?: PluginCard;
  /** The icon of each of its tool calls, by normalized tool name, from the UI
   *  toolkit's set (`@ui/wa/iconNames`); the generic one otherwise. */
  readonly icons?: Readonly<Record<string, string>>;
  /** The tools, by normalized tool name, whose output the transcript paints
   *  as a terminal session, as it paints `bash`'s. */
  readonly terminalOutput?: readonly string[];
}

/** A plugin of TeXRA's list, as the process's tool table holds it. */
export type TexraPlugin = Plugin & PluginDisplay;

/** `plugin`, checked against its own services and frozen. `Extra` is what its
 *  kind of plugin states besides (`CodingAgentFacts`). The type arguments are
 *  written, never inferred: inference would accept a service no layer serves
 *  and a misspelled field. */
export const texraPlugin = <
  RProcess = never,
  RSession = never,
  Extra = unknown,
>(
  plugin: PluginDefinition<NoInfer<RProcess>, NoInfer<RSession>> &
    PluginDisplay &
    NoInfer<Extra>,
): TexraPlugin & Extra =>
  // cast: `definePlugin` answers the value it was given, typed as the
  // harness's part of it alone.
  definePlugin<RProcess, RSession>(plugin) as TexraPlugin & Extra;
