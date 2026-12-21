/**
 * A plugin of TeXRA's list from its definition: what `definePlugin` makes of
 * a harness plugin, for one that also carries its card and icons.
 */
// Local imports - harness
import { definePlugin, type Plugin } from '@texra-ai/worldline/plugins';

// Local imports - tools
import type { TexraPlugin } from '@texra/tools/registry';

/** `plugin` itself, frozen as `definePlugin` freezes a definition: its card,
 *  icons and the rest are one value every session of the process reads. */
export const texraPlugin = <const P extends TexraPlugin>(plugin: P): P => {
  definePlugin(plugin);
  return plugin;
};

/**
 * The prompt section naming a plugin's programs, `kind` saying what they
 * work on. The script tool's description lists the programs, so only a run
 * offered `program` without `script` reads them here.
 */
export const programsPrompt =
  (
    kind: string,
    programs: NonNullable<Plugin['programs']>,
  ): NonNullable<Plugin['prompt']> =>
  ({ offered }) =>
    offered.includes('program') && !offered.includes('script')
      ? `${kind} programs you can start with the \`program\` tool: ${Object.entries(
          programs,
        )
          .map(([name, { description }]) => `\`${name}\` (${description})`)
          .join('; ')}.`
      : '';
