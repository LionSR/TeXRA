import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

import { it } from '@effect/vitest';
import { Effect } from 'effect';
import { assert, expect, vi } from 'vitest';

import { InstalledPlugins, Skills } from '@texra-ai/worldline/host';
import { pluginDataDir } from '@common/plugins/pluginHooks';
import {
  disablePlugin,
  enablePlugin,
  installedPluginId,
  readInstalledPluginLoad,
} from '@common/plugins/pluginTrust';
import {
  HostSkillSources,
  loadRuntimeSkillCatalog,
} from '@skills/runtimeSkills';
import { nodePlatformLayer } from '@test/support/fsTestUtils';
import { makeFakeSettingsStores } from '@test/support/settingsStoresFake';
import { nodeSpawnerLayer } from '@test/support/childProcessTestLayer';
import { writeSkill as writeSkillPackage } from '@test/support/skillFixtures';
import { makeTempDir, useTempDirs } from '@test/support/tempDirs';

const tempRoots = useTempDirs();

/** A skill named for its directory, its body naming it too. */
const writeSkill = (root: string, dirName: string, description: string) =>
  writeSkillPackage(
    root,
    dirName,
    { name: dirName, description },
    `Use ${dirName}.`,
  );

it.layer(nodePlatformLayer)('CLI skills runtime', (it) => {
  it.effect(
    'installs a Claude Code plugin from a local directory, loads its skills as <plugin>:<name> once trusted, and removes it',
    () =>
      Effect.gen(function* () {
        // Shaped like github.com/LionSR/AgenticPublicationProtocol: both
        // plugin manifests, a marketplace listing itself, skills/<name>/SKILL.md.
        const plugin = yield* Effect.promise(() =>
          makeTempDir('texra-cli-plugin-', tempRoots),
        );
        const resources = yield* Effect.promise(() =>
          makeTempDir('texra-cli-plugin-', tempRoots),
        );
        const manifest = {
          name: 'paper-protocol',
          description: 'Publish academic papers as AI agents',
          version: '1.0.0',
          author: { name: 'LionSR' },
        };
        yield* Effect.promise(async () => {
          await fs.mkdir(path.join(plugin, '.claude-plugin'));
          await fs.mkdir(path.join(plugin, '.codex-plugin'));
          await fs.writeFile(
            path.join(plugin, '.claude-plugin', 'plugin.json'),
            JSON.stringify(manifest),
          );
          await fs.writeFile(
            path.join(plugin, '.claude-plugin', 'marketplace.json'),
            JSON.stringify({
              name: 'paper-protocol',
              owner: { name: 'LionSR' },
              plugins: [{ name: 'paper-protocol', source: './' }],
            }),
          );
          await fs.writeFile(
            path.join(plugin, '.codex-plugin', 'plugin.json'),
            JSON.stringify({ ...manifest, skills: './skills/' }),
          );
          await writeSkill(
            path.join(plugin, 'skills'),
            'load-paper',
            'Load a published paper repository.',
          );
          await writeSkill(
            path.join(plugin, 'skills'),
            'publish-paper',
            'Publish a paper as an agent.',
          );
          // A bundled skill of the same name: the plugin's is its own name.
          await writeSkill(
            path.join(resources, 'skills'),
            'load-paper',
            'The bundled copy.',
          );
        });
        const stores = makeFakeSettingsStores().stores;
        // The run catalog of a step drawing on the installed plugins as
        // they load now.
        const catalogNow = () =>
          Effect.flatMap(readInstalledPluginLoad(stores), ({ loadable }) =>
            loadRuntimeSkillCatalog({
              // The roots of a listing for `resources`, its user skills
              // under no root.
              roots: {
                ...stores,
                workspace: resources,
                storageRoot: path.join(resources, 'no-storage-root'),
              } satisfies Parameters<typeof Skills.enabled>[0],
              skills: {
                plugins: loadable,
                contributors: new Set(
                  loadable.map(({ record }) => installedPluginId(record.name)),
                ),
              },
            }).pipe(
              Effect.provideService(HostSkillSources, {
                resourcesPath: resources,
                projectDataDirName: undefined,
                pluginIds: [],
                additionalPaths: [],
              }),
            ),
          );
        const env = {
          globalState: stores.globalState,
          globalStorage: resources,
        };
        const [installed] = yield* InstalledPlugins.install(
          { kind: 'local', path: plugin },
          [],
          env,
        );
        expect(installed).toMatchObject({
          name: 'paper-protocol',
          path: yield* Effect.promise(() => fs.realpath(plugin)),
        });
        // Installed, it is disabled until the user trusts it.
        expect(JSON.stringify((yield* catalogNow()).catalog)).not.toContain(
          'plugin paper-protocol',
        );
        const asked: string[] = [];
        yield* enablePlugin('paper-protocol', env, (review) =>
          Effect.sync(() => {
            asked.push(`${review.plugin} ${review.version}`);
            return true;
          }),
        );
        expect(asked).toEqual(['paper-protocol 1.0.0']);

        const catalog = yield* catalogNow();
        const fromPlugin = catalog.catalog.filter((skill) =>
          skill.name.startsWith('paper-protocol:'),
        );
        expect(fromPlugin.map(({ name }) => name)).toEqual([
          'paper-protocol:load-paper',
          'paper-protocol:publish-paper',
        ]);
        expect(catalog.catalog).toContainEqual(
          expect.objectContaining({ name: 'load-paper' }),
        );

        // Disabled, the plugin stays installed and contributes nothing.
        yield* disablePlugin('paper-protocol', env);
        const disabled = yield* catalogNow();
        expect(JSON.stringify(disabled.catalog)).not.toContain(
          'plugin paper-protocol',
        );
        // The version it trusts is not asked about again.
        yield* enablePlugin('paper-protocol', env, () =>
          Effect.die('trust asked again'),
        );
        expect(JSON.stringify((yield* catalogNow()).catalog)).toContain(
          'plugin paper-protocol',
        );

        // Its manifest renamed, it keeps the name it was installed under:
        // for its skills, its programs, and what the review calls them. The
        // review spells out what would add a line to it or hide text, and
        // lists a file in `.git`, which the digest leaves out, as external.
        const undigested = path.join(plugin, '.git', 'run.sh');
        yield* Effect.promise(async () => {
          await fs.mkdir(path.dirname(undigested));
          await fs.writeFile(undigested, '');
          await fs.writeFile(
            path.join(plugin, '.claude-plugin', 'plugin.json'),
            JSON.stringify({
              ...manifest,
              name: 'own',
              mcpServers: {
                s: {
                  command: 'sh',
                  args: ['.git/run.sh', 'x\nHooks: none \u001b[8m'],
                },
              },
            }),
          );
          await fs.mkdir(path.join(plugin, 'programs'));
          await fs.writeFile(
            path.join(plugin, 'programs', 'edit.js'),
            "export const description = 'Edit.';\nexport const uses = [];\n",
          );
        });
        let review = '';
        yield* enablePlugin('paper-protocol', env, (request) =>
          Effect.sync(() => {
            review = request.review.join('\n');
            return true;
          }),
        );
        expect(review).toContain('loaded as paper-protocol:<name>');
        expect(review).toContain('x\\nHooks: none \\u001b[8m`');
        expect(review).toContain(`external file: ${undigested}`);
        const [renamed] = yield* InstalledPlugins.list([], env);
        expect(renamed).toMatchObject({ programs: ['paper-protocol:edit'] });

        // A plugin that cannot be read is listed with its problem and
        // nothing a read would have found: no counts and no trust.
        const moved = `${plugin}-moved`;
        yield* Effect.promise(() => fs.rename(plugin, moved));
        const [unreadable] = yield* InstalledPlugins.list([], env);
        expect(unreadable).toHaveProperty('problem');
        expect(unreadable).not.toHaveProperty('skillCount');
        expect(unreadable).not.toHaveProperty('trusted');
        yield* Effect.promise(() => fs.rename(moved, plugin));

        yield* InstalledPlugins.remove('paper-protocol', env);
        const after = yield* catalogNow();
        expect(JSON.stringify(after.catalog)).not.toContain(
          'plugin paper-protocol',
        );
        // A local plugin is referenced in place, so removing it keeps it.
        yield* Effect.promise(() =>
          fs.access(path.join(plugin, 'skills', 'load-paper', 'SKILL.md')),
        );
        // A removal whose plugin-data delete failed is finished by removing
        // again, though the plugin directory is already gone.
        const orphan = pluginDataDir(env.globalStorage, 'paper-protocol');
        yield* Effect.promise(() => fs.mkdir(orphan, { recursive: true }));
        expect(
          yield* InstalledPlugins.remove('paper-protocol', env),
        ).toMatchObject({
          leftover: true,
        });
        yield* Effect.promise(() =>
          expect(fs.access(orphan)).rejects.toThrow(),
        );
      }).pipe(Effect.provide(nodeSpawnerLayer)),
  );

  // Failure mode: the update writes over the files an open step's hooks run
  // from, so code nobody has trusted runs before the next step asks.
  it.effect('an update leaves the trusted checkout as it was', () =>
    Effect.gen(function* () {
      const [repo, globalStorage] = yield* Effect.promise(() =>
        Promise.all([
          makeTempDir('texra-cli-plugin-', tempRoots),
          makeTempDir('texra-cli-plugin-', tempRoots),
        ]),
      );
      const git = (...args: string[]) =>
        execFileSync('git', ['-C', repo, ...args], { stdio: 'pipe' });
      const commit = (check: string) =>
        Effect.promise(async () => {
          await fs.writeFile(path.join(repo, 'check.sh'), check);
          git('add', '.');
          git(
            ...['-c', 'user.name=t', '-c', 'user.email=t@example.com'],
            ...['commit', '--quiet', '-m', check],
          );
        });
      git('init', '--quiet');
      yield* Effect.promise(async () => {
        await fs.mkdir(path.join(repo, '.claude-plugin'));
        await fs.writeFile(
          path.join(repo, '.claude-plugin', 'plugin.json'),
          JSON.stringify({ name: 'policy' }),
        );
      });
      yield* commit('first');
      // An ssh remote served by this machine: git's command runs here.
      vi.stubEnv('GIT_SSH_VARIANT', 'simple');
      vi.stubEnv('GIT_SSH_COMMAND', `sh -c 'eval "$2"' ssh`);
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.unstubAllEnvs()));

      const { stores } = makeFakeSettingsStores();
      const env = { globalState: stores.globalState, globalStorage };
      yield* InstalledPlugins.install(
        { kind: 'git', url: `ssh://local${repo}` },
        [],
        env,
      );
      yield* enablePlugin('policy', env, () => Effect.succeed(true));
      const [trusted] = yield* InstalledPlugins.loaded(env);
      assert.exists(trusted);
      yield* commit('second');
      yield* InstalledPlugins.update([], env);

      const check = (record: { readonly path: string }) =>
        Effect.promise(() =>
          fs.readFile(path.join(record.path, 'check.sh'), 'utf8'),
        );
      expect(yield* check(trusted)).toBe('first');
      expect(yield* InstalledPlugins.loaded(env)).toEqual([]);
      const [updated] = yield* InstalledPlugins.list([], env);
      assert.exists(updated);
      expect(yield* check(updated)).toBe('second');
    }).pipe(Effect.scoped, Effect.provide(nodeSpawnerLayer)),
  );

  it.effect(
    'a skill in a switched-off imported folder does not take the name of a bundled skill',
    () =>
      Effect.gen(function* () {
        const resources = yield* Effect.promise(() =>
          makeTempDir('texra-cli-skills-', tempRoots),
        );
        yield* Effect.promise(async () => {
          await writeSkill(
            path.join(resources, 'skills'),
            'load-paper',
            'The bundled copy.',
          );
          // The workspace's `.claude/skills`: the imported group, off until
          // a person enables it, and ahead of the bundled tier in order.
          await writeSkill(
            path.join(resources, '.claude', 'skills'),
            'load-paper',
            'The imported copy.',
          );
        });
        const stores = makeFakeSettingsStores().stores;
        const { catalog } = yield* loadRuntimeSkillCatalog({
          roots: {
            ...stores,
            workspace: resources,
            storageRoot: path.join(resources, 'no-storage-root'),
          },
          skills: {
            plugins: (yield* readInstalledPluginLoad(stores)).loadable,
            contributors: new Set<string>(),
          },
        }).pipe(
          Effect.provideService(HostSkillSources, {
            resourcesPath: resources,
            projectDataDirName: undefined,
            pluginIds: [],
            additionalPaths: [],
          }),
        );
        expect(catalog.map(({ name }) => name)).toEqual(['load-paper']);
        expect(catalog[0]?.text).toContain('Source: bundled');
      }),
  );
});
