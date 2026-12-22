/**
 * A script's run: the one `script` call a run opened on
 * (`AgentConfig.script`) makes, and what a completed program's run reports.
 * A background script records its call whole. A program records its name
 * and arguments; its call is two generated lines over the module its plugin
 * registers (`Plugin.programs`) or, for a program read from a file (an
 * installed plugin's `<plugin>:<name>`, the agent's own `own:<name>`), the
 * module that file holds, and its tools are the ones its registration or
 * its file lists for it.
 */
import { Effect, FileSystem, Result, Schema } from 'effect';

import { readOwnPrograms } from '@agent/memory/ownPrograms';
import { LaunchRefused } from '@common/errors/agentErrors';
import type { PluginPrograms } from '@common/plugins/pluginPrograms';
import {
  enabledPluginSources,
  readInstalledPluginLoad,
} from '@common/plugins/pluginTrust';
import { AppState } from '@platform/interfaces';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import {
  backgroundScriptOf,
  programOf,
  programOrigin,
  scriptModuleSpecifier,
  splitQualifiedName,
  type AgentConfig,
  type ProgramOrigin,
} from '@shared/schemas';
import { ToolRegistry, type Program } from '@tools/toolTable';
import { sha256 } from '@utils/core/idHash';

/**
 * The script a program's run makes: import the program's module (a
 * registered one is `builtIn:<name>`, one read from a file is its own
 * name) and call its default export with its own `args` and the launch's
 * instruction and files. What that resolves to is the script's return, so
 * the run ends with it as its output.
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
    (
      {
        listed: scriptModuleSpecifier(name),
        installed: name,
        own: name,
      } satisfies Record<ProgramOrigin, string>
    )[programOrigin(name)],
  )});
return await program(${JSON.stringify(args)}, ${JSON.stringify({
    instruction: launch.instruction,
    inputFiles: launch.inputFiles,
    contextFiles: launch.contextFiles,
    mediaFiles: launch.mediaFiles,
  })});`;

/** The `script` call a run opened on `script` makes, and the tools its run
 *  offers that call: what a background script records, and what a
 *  program's run generates. */
export type ScriptCall = Omit<
  Extract<AgentConfig['script'], { kind: 'background' }>,
  'kind'
>;

/** The revision of the code a script runs with `modules` to import: one
 *  digest of every module's source by its specifier, with no import
 *  followed, so a change to any helper is a new revision. */
export const moduleRevision = (modules: {
  readonly [specifier: string]: string;
}): string => sha256(modules);

/** The program started by `name` in the project at `roots`. Only the files
 *  of the name's origin are read: none for a listed program. A name no
 *  plugin offers (one of a plugin this process does
 *  not load, or one read from a file that is not loaded now, with why) is
 *  the launch's rejection. */
const registeredProgram = Effect.fn('registeredProgram')(function* (
  name: string,
  roots: Pick<WorkspaceRoots, 'storage'>,
): Effect.fn.Return<
  Program,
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
    const stores = { globalState: yield* AppState };
    const { sources } = yield* enabledPluginSources(stores);
    const plugin = splitQualifiedName(name)?.plugin;
    const owner = sources.find((source) => source.name === plugin);
    const read = owner && (yield* owner.load);
    const found =
      read && Result.isSuccess(read)
        ? find(read.success.plugin.programs)
        : undefined;
    if (found) return found;
    // Only a miss reads the other plugins: it lists what there is to start
    // and every problem, in installation order.
    const { loadable, withheld } = yield* readInstalledPluginLoad(stores);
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
 * `roots`: the run is named for the program and has no agent's prompt or
 * tools (its script is all it runs). Fails for a program no plugin
 * registers now.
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
