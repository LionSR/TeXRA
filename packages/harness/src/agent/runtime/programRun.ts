/**
 * The one `script` call a script's run makes (`AgentConfig.script`). A
 * background script records its call whole. A program records its name and
 * arguments; its call is two generated lines over its module, listed by its
 * plugin (`Plugin.scriptModules`) or read from a file (an installed plugin's
 * `<plugin>:<name>`, the agent's own `own:<name>`).
 */
import { Effect, FileSystem, Result, Schema } from 'effect';

import { readOwnPrograms } from '@agent/memory/ownPrograms';
import { LaunchRefused } from '@common/errors/agentErrors';
import type { PluginPrograms } from '@common/plugins/pluginPrograms';
import {
  loadEnabledPlugin,
  readInstalledPluginLoad,
} from '@common/plugins/pluginLoad';
import { AppState } from '@shared/config/settings';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import {
  backgroundScriptOf,
  programOf,
  programOrigin,
  scriptModuleSpecifier,
  splitQualifiedName,
  type AgentConfig,
} from '@shared/schemas';
import { ToolRegistry, type Program } from '@tools/toolTable';
import { sha256 } from '@utils/core/idHash';

/** The module a named launch imports, also the key of its step's revision. */
export const programModule = (name: string): string =>
  programOrigin(name) === 'listed' ? scriptModuleSpecifier(name) : name;

/**
 * The script a program's run makes: import the program's module and call its
 * default export with its own `args` and the launch's instruction and files.
 */
const programScript = (
  name: string,
  args: Readonly<Record<string, Schema.Json>>,
  launch: Pick<
    AgentConfig,
    'instruction' | 'inputFiles' | 'contextFiles' | 'mediaFiles'
  >,
): string =>
  `const { default: program } = await import(${JSON.stringify(
    programModule(name),
  )});
return await program(${JSON.stringify(args)}, ${JSON.stringify({
    instruction: launch.instruction,
    inputFiles: launch.inputFiles,
    contextFiles: launch.contextFiles,
    mediaFiles: launch.mediaFiles,
  })});`;

/** The `script` call a run opened on `script` makes, and the tools its run
 *  offers that call. */
export type ScriptCall = Omit<
  Extract<AgentConfig['script'], { kind: 'background' }>,
  'kind'
>;

/** The revision of the code a script runs with `modules` to import. No import
 *  is followed, so a change to any helper is a new revision. */
export const moduleRevision = (modules: {
  readonly [specifier: string]: string;
}): string => sha256(modules);

/** The program started by `name` in the project at `roots`. Only the files of
 *  the name's origin are read: none for a listed program. */
const registeredProgram = Effect.fn('registeredProgram')(function* (
  name: string,
  roots: Pick<WorkspaceRoots, 'storage'>,
): Effect.fn.Return<
  Pick<Program, 'tools'>,
  LaunchRefused,
  ToolRegistry | AppState | FileSystem.FileSystem
> {
  const listed = (yield* ToolRegistry).programs;
  const registered = listed.get(name);
  if (registered) return registered;
  const origin = programOrigin(name);
  const find = (programs: PluginPrograms) =>
    programs.loaded.find((program) => program.name === name);
  let files: PluginPrograms = { loaded: [], refused: [] };
  if (origin === 'own') {
    files = yield* readOwnPrograms(roots.storage, name);
    const found = find(files);
    if (found) return found;
  } else if (origin === 'installed') {
    const plugin = splitQualifiedName(name)?.plugin;
    const read = plugin && (yield* loadEnabledPlugin(plugin));
    const found =
      read && Result.isSuccess(read)
        ? find(read.success.plugin.programs)
        : undefined;
    if (found) return found;
    // Only a miss reads the other plugins: it lists what there is to start
    // and every problem, in installation order.
    const { loadable, withheld } = yield* readInstalledPluginLoad;
    files = {
      loaded: loadable.flatMap(({ plugin }) => plugin.programs.loaded),
      refused: [
        ...withheld.map(({ reason }) => reason),
        ...loadable.flatMap(({ plugin }) => plugin.programs.refused),
      ],
    };
  }
  const names = new Set([
    ...listed.keys(),
    ...files.loaded.map((program) => program.name),
  ]);
  return yield* new LaunchRefused({
    message: [
      `No plugin registers a program named '${name}'. The programs are: ${[...names].join(', ') || 'none'}.`,
      ...files.refused,
    ].join(' '),
  });
});

/**
 * What launches the program `name` as a run of its own in the project at
 * `roots`. Fails for a program no plugin registers now.
 */
export const programLaunch = Effect.fn('programLaunch')(function* (
  name: string,
  args: Readonly<Record<string, Schema.Json>>,
  roots: Pick<WorkspaceRoots, 'storage'>,
) {
  yield* registeredProgram(name, roots);
  return {
    label: name,
    script: { kind: 'program' as const, name, args },
  } satisfies Partial<AgentConfig>;
});

/** The call the script run of `config` makes in the project at `roots`
 *  ({@link ScriptCall}), or null for a run that asks its model. */
export const scriptCallOf = Effect.fn('scriptCallOf')(function* (
  config: AgentConfig,
  roots: Pick<WorkspaceRoots, 'storage'>,
): Effect.fn.Return<
  ScriptCall | null,
  LaunchRefused,
  ToolRegistry | AppState | FileSystem.FileSystem
> {
  const background = backgroundScriptOf(config);
  if (background !== null) return background;
  const program = programOf(config);
  if (program === null) return null;
  const { tools } = yield* registeredProgram(program.name, roots);
  return {
    code: programScript(program.name, program.args, config),
    title: program.name,
    tools,
  };
});
