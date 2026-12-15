// Node imports
import { join } from 'node:path';

// Third-party imports
import {
  Effect,
  FileSystem,
  type Path,
  type PlatformError,
  Predicate,
  Stream,
} from 'effect';

// Local imports
import { normalizeFilePath } from '@texra-ai/worldline/schemas';
import {
  listedEntryGone,
  meansAbsent,
  readDirectoryTypedTolerant,
} from '@texra-ai/worldline/node';
import {
  passesFileFilters,
  prepareFileFilters,
  shouldVisitDirectory,
  type FileFilterConfig,
} from '@texra/common/files/fileListingRules';

type Paths = Stream.Stream<
  string,
  PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path
>;

/**
 * Each directory's own entries precede its children. A presence check can
 * stop at a file in the project root without reading another directory.
 * Listings a user picks from follow links. Anything that can rewrite or
 * delete files skips links, so it never acts outside the tree it was given.
 */
export function workspacePaths(
  root: string,
  filters: Pick<FileFilterConfig, 'excludeDirs'>,
  links: 'follow' | 'skip',
  select: (path: string, type: 'Directory' | 'File') => boolean,
): Paths {
  const visit = (
    directory: string,
    relative: string,
    read: ReturnType<typeof readDirectoryTypedTolerant>,
  ): Paths =>
    Stream.unwrap(
      Effect.map(read, (entries) => {
        const here: string[] = [];
        const children: Paths[] = [];
        const linked: string[] = [];
        for (const [name, type] of entries) {
          if (type === 'SymbolicLink' && links === 'follow') linked.push(name);
          if (type !== 'Directory' && type !== 'File') continue;
          const path = normalizeFilePath(
            relative ? `${relative}/${name}` : name,
          );
          if (type === 'Directory') {
            if (!shouldVisitDirectory(path, filters)) continue;
            const child = join(directory, name);
            children.push(
              visit(child, path, readDirectoryTypedTolerant(child)).pipe(
                Stream.catchIf(meansAbsent, () => Stream.empty),
              ),
            );
          }
          if (select(path, type)) here.push(path);
        }
        if (linked.length) {
          // Follow links only after a consumer asks for more than the direct
          // matches. Their targets obey the same rules as ordinary entries.
          const targets = Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const rows = yield* Effect.forEach(
              linked,
              (name) =>
                fs.stat(join(directory, name)).pipe(
                  Effect.map(({ type }) => [name, type] as const),
                  Effect.catchIf(
                    (error) =>
                      listedEntryGone(error) ||
                      error.reason._tag === 'PermissionDenied',
                    () => Effect.undefined,
                  ),
                ),
              { concurrency: 8 },
            );
            return rows.filter(Predicate.isNotUndefined);
          });
          children.push(visit(directory, relative, targets));
        }
        const paths = Stream.fromIterable(here);
        return children.length === 0
          ? paths
          : Stream.concat(paths, Stream.mergeAll(children, { concurrency: 8 }));
      }),
    );
  return visit(root, '', readDirectoryTypedTolerant(root));
}

/** Paths a file picker, label search or formatter accepts, relative to the root. */
export function workspaceFiles(
  root: string,
  config: FileFilterConfig,
  links: 'follow' | 'skip',
) {
  const filters = prepareFileFilters(config);
  return workspacePaths(
    root,
    filters,
    links,
    (path, type) => type === 'File' && passesFileFilters(path, filters),
  );
}

/** Full listings visit sibling directories concurrently and sort the result. */
export const sortedPaths = <E, R>(paths: Stream.Stream<string, E, R>) =>
  Stream.runCollect(paths).pipe(
    Effect.map((files) => files.sort((a, b) => a.localeCompare(b))),
  );
