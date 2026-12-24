/**
 * The machine a project is on (`OpenOptions.machine`), as the project's
 * session reaches it: the project's files and commands there, the files the
 * host keeps for itself here.
 */
import * as path from 'node:path';

import { Effect, FileSystem, Layer, PlatformError } from 'effect';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

import type { WorkspaceRoots } from '@platform/workspaceRoots';
import { HostSkillSources } from '@skills/runtimeSkills';
import { ToolAvailability } from '@tools/toolAvailability';
import type { ToolCatalog, ToolRegistry } from '@tools/toolTable';
import { isPathWithin } from '@utils/core/pathCore';
import { canonicalizeWorkspaceRoot } from '@utils/system/nodeWorkspace';

/** Where a project's files are and its commands run. */
export type ProjectMachine = Layer.Layer<
  FileSystem.FileSystem | ChildProcessSpawner
>;

/** The folders of `roots` and of the host's skills, each as it is spelled
 *  and where it really is. */
const hostFolders = Effect.fnUntraced(function* (roots: WorkspaceRoots) {
  const skills = yield* HostSkillSources;
  return [
    roots.storageRoot,
    roots.storage,
    roots.globalStorage,
    ...(skills
      ? [
          skills.resourcesPath,
          ...skills.additionalPaths.filter(path.isAbsolute),
        ]
      : []),
  ].flatMap((folder) => [folder, canonicalizeWorkspaceRoot(folder)]);
});

/** One file system that asks, for each path, the one `at` names. Temporary
 *  files are `machine`'s, where the commands that read them run. */
function split(
  machine: FileSystem.FileSystem,
  at: (file: string) => FileSystem.FileSystem,
): FileSystem.FileSystem {
  /** An operation on two paths, which one file system must hold. */
  const both = (
    method: string,
    from: string,
    to: string,
    run: (
      fs: FileSystem.FileSystem,
    ) => Effect.Effect<void, PlatformError.PlatformError>,
  ) =>
    at(from) === at(to)
      ? run(at(from))
      : Effect.fail(
          PlatformError.badArgument({
            module: 'FileSystem',
            method,
            description: `${from} and ${to} are on two machines`,
          }),
        );
  return FileSystem.make({
    makeTempDirectory: machine.makeTempDirectory,
    makeTempDirectoryScoped: machine.makeTempDirectoryScoped,
    makeTempFile: machine.makeTempFile,
    makeTempFileScoped: machine.makeTempFileScoped,
    access: (file, options) => at(file).access(file, options),
    chmod: (file, mode) => at(file).chmod(file, mode),
    chown: (file, uid, gid) => at(file).chown(file, uid, gid),
    copy: (from, to, options) =>
      both('copy', from, to, (fs) => fs.copy(from, to, options)),
    copyFile: (from, to) =>
      both('copyFile', from, to, (fs) => fs.copyFile(from, to)),
    link: (from, to) => both('link', from, to, (fs) => fs.link(from, to)),
    lstat: (file) => at(file).lstat(file),
    makeDirectory: (file, options) => at(file).makeDirectory(file, options),
    open: (file, options) => at(file).open(file, options),
    readDirectory: (file, options) => at(file).readDirectory(file, options),
    readDirectoryEntries: (file) => at(file).readDirectoryEntries(file),
    readFile: (file) => at(file).readFile(file),
    readLink: (file) => at(file).readLink(file),
    realPath: (file) => at(file).realPath(file),
    remove: (file, options) => at(file).remove(file, options),
    rename: (from, to) => both('rename', from, to, (fs) => fs.rename(from, to)),
    stat: (file) => at(file).stat(file),
    symlink: (from, to) =>
      both('symlink', from, to, (fs) => fs.symlink(from, to)),
    truncate: (file, length) => at(file).truncate(file, length),
    utimes: (file, atime, mtime) => at(file).utimes(file, atime, mtime),
    watch: (file, options) => at(file).watch(file, options),
    writeFile: (file, data, options) => at(file).writeFile(file, data, options),
  });
}

/**
 * `session` over the machine its project is on, or as it is for a project on
 * this one. What the host keeps, its storage and its skills, stays with this
 * process's file system. The plugins' programs are the machine's own, so they
 * are looked for there, and what is found is the session's alone: the
 * process's `ToolAvailability` tells projects apart by folder, and two
 * machines can each have a `/workspace`.
 */
export const onProjectMachine =
  (machine: ProjectMachine | undefined, roots: WorkspaceRoots) =>
  <A, E, R>(
    session: Layer.Layer<A, E, R>,
  ): Layer.Layer<
    A,
    E,
    R | FileSystem.FileSystem | ToolCatalog | ToolRegistry
  > => {
    if (machine === undefined) return session;
    const project = Layer.unwrap(
      Effect.gen(function* () {
        const host = yield* FileSystem.FileSystem;
        const folders = yield* hostFolders(roots);
        return Layer.effect(
          FileSystem.FileSystem,
          Effect.map(FileSystem.FileSystem, (there) =>
            split(there, (file) =>
              folders.some((folder) => isPathWithin(folder, path.resolve(file)))
                ? host
                : there,
            ),
          ),
        ).pipe(Layer.provideMerge(machine));
      }),
    );
    return session.pipe(
      Layer.provide(ToolAvailability.layer.pipe(Layer.provideMerge(project))),
    );
  };
