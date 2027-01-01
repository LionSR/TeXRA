import * as path from 'node:path';

import { Effect } from 'effect';

import type { LoadablePlugin } from '@common/plugins/pluginLoad';
import { agentHome } from '@utils/system/platformPaths';

import type { SkillSource, SkillSourceTier } from './loadSkills';

/**
 * A process's skill sources: its bundled resources tree, under which each of
 * its tool plugins ships its bundled skills (`plugins/<id>/skills`), the folder
 * it keeps in each project, and its extra skill roots. Discovery reads custom
 * roots, project skills, user skills (the storage root's `skills/`) and the
 * bundled ones in that precedence. A process given none discovers no skills at
 * all.
 */
export interface HostSkillOptions {
  readonly resourcesPath: string;
  /**
   * The folder the host keeps in each project, relative to a session's
   * workspace (TeXRA's `.texra`): its `skills/` holds the project's own skills.
   */
  readonly projectDataDirName?: string;
  /** Custom skill roots, which take precedence over project, user and
   *  bundled skills; a relative path resolves from the workspace, else the
   *  home directory. None when absent. */
  readonly additionalPaths?: readonly string[];
}

/**
 * The other agent tools' folders whose `skills/` are discovered beside a
 * workspace and the home folder, in the `interop` scope, which
 * `skills.disabledSources` keeps out of runs by default.
 */
const INTEROP_SKILL_DIRS = Object.freeze([
  '.agents',
  '.claude',
  '.codex',
  '.gemini',
] as const);

type InteropSkillDir = (typeof INTEROP_SKILL_DIRS)[number];

/** Each other agent tool's home folder: under `home`, or where the tool's
 *  own variable names it. */
export const interopHomes = (home: string) =>
  Effect.all({
    '.agents': Effect.succeed(path.join(home, '.agents')),
    '.claude': agentHome('CLAUDE_CONFIG_DIR', '.claude', home),
    '.codex': agentHome('CODEX_HOME', '.codex', home),
    '.gemini': Effect.succeed(path.join(home, '.gemini')),
  } satisfies Record<InteropSkillDir, Effect.Effect<string>>);

/** What one discovery reads its sources from. */
export interface SkillSourceCall {
  readonly resourcesPath: string;
  readonly projectDataDirName: string | undefined;
  readonly pluginIds: readonly string[];
  /** The custom roots, relative ones resolved from the workspace. */
  readonly additionalPaths: readonly string[];
  /** The session's workspace; a session without one has no project skills. */
  readonly cwd: string | undefined;
  readonly home: string;
  /** Each other agent tool's home folder (`interopHomes`). */
  readonly agentHomes: Readonly<Record<InteropSkillDir, string>>;
  readonly storageRoot: string;
  readonly plugins: readonly LoadablePlugin[];
}

function interopRoots(
  folderOf: (dir: InteropSkillDir) => string,
  scopeLabel: string,
): SkillSource[] {
  return INTEROP_SKILL_DIRS.map((dir) => ({
    scope: 'interop',
    path: path.join(folderOf(dir), 'skills'),
    label: `${dir} ${scopeLabel}`,
  }));
}

/**
 * The tiers one discovery scans, in precedence order.
 *
 * Installed plugins sit right below the user's own skills and carry the `user`
 * scope: installing one is a per-user act, so the user source switch governs
 * both. Their skills are named `<plugin>:<name>`, so they never shadow a skill
 * of another source.
 *
 * The bundled tier pools the resources tree's skills with each tool plugin's. A
 * tool plugin's switch (`tools.disabled`) gates its own, and a run's step lists
 * them while it pins the plugin. A failed dependency probe does not hide them:
 * they are often what tells the user how to install the dependency it probes
 * for.
 */
export function skillTiers(call: SkillSourceCall): SkillSourceTier[] {
  const { cwd, home, projectDataDirName, resourcesPath } = call;
  const tiers: SkillSourceTier[] = [
    {
      // A relative path with no workspace resolves from the home directory.
      sources: call.additionalPaths.map((candidate) => ({
        scope: 'custom',
        path: path.resolve(cwd ?? home, candidate),
        label: 'custom',
        required: true,
      })),
    },
    {
      sources:
        cwd === undefined || projectDataDirName === undefined
          ? []
          : [
              {
                scope: 'project',
                path: path.join(cwd, projectDataDirName, 'skills'),
                label: 'project',
              },
            ],
    },
    {
      sources:
        cwd === undefined
          ? []
          : interopRoots((dir) => path.join(cwd, dir), 'project'),
    },
    {
      sources: [
        {
          scope: 'user',
          path: path.join(call.storageRoot, 'skills'),
          label: 'user',
        },
      ],
    },
    {
      // A root that has gone missing since the plugin loaded is reported.
      sources: call.plugins.flatMap(({ record, plugin }) => {
        const source = (entry: string, command: boolean): SkillSource => ({
          scope: 'user',
          path: path.join(record.path, entry),
          label: `plugin ${record.name}`,
          required: true,
          plugin: { kind: 'installed', name: record.name, command },
        });
        return [
          ...plugin.skills.map((skills) => source(skills, false)),
          ...plugin.commands.map((command) => source(command, true)),
        ];
      }),
    },
    { sources: interopRoots((dir) => call.agentHomes[dir], 'user') },
    {
      pooled: true,
      sources: [
        {
          scope: 'bundled',
          path: path.join(resourcesPath, 'skills'),
          label: 'bundled',
        },
        // A plugin that ships none has no such directory, which reads as none.
        ...call.pluginIds.map((pluginId): SkillSource => ({
          scope: 'bundled',
          path: path.join(resourcesPath, 'plugins', pluginId, 'skills'),
          label: 'bundled',
          plugin: { kind: 'tool', id: pluginId },
        })),
      ],
    },
  ];
  // A path seen twice keeps its first occurrence, required if any is.
  const required = new Set(
    tiers
      .flatMap(({ sources }) => sources)
      .filter((source) => source.required)
      .map((source) => path.resolve(source.path)),
  );
  const seen = new Set<string>();
  return tiers.flatMap((tier) => {
    const sources = tier.sources.flatMap((source) => {
      const key = path.resolve(source.path);
      if (seen.has(key)) return [];
      seen.add(key);
      return [
        { ...source, path: key, ...(required.has(key) && { required: true }) },
      ];
    });
    return sources.length === 0 ? [] : [{ ...tier, sources }];
  });
}
