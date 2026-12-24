/** The LaTeX auxiliary files a preview leaves behind. */
// Standard library imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem, Option } from 'effect';

// Local imports
import { meansAbsent, statIfPresent } from '@texra-ai/worldline/node';
import { logFailure, withLogChannel } from '@texra-ai/worldline/plugins';

const CHANNEL = 'Housekeeping';

/** Exact suffixes after the source's stem. Backups have a variable suffix. */
const AUX_EXTENSIONS = Object.freeze([
  '.pdf',
  '.aux',
  '.bbl',
  '.blg',
  '.fdb_latexmk',
  '.fls',
  '.log',
  '.out',
  '.synctex.gz',
  '.bib',
  '.nav',
  '.run.xml',
  '.snm',
  '.toc',
  '-blx.bib',
  'Notes.bib',
]);

/**
 * Auxiliary files for the sources of one preview, staged in the same folder.
 * Read that folder and the folder the host's build wrote into (`buildFolder`,
 * when the build answered one) once. The listings rule out absent names.
 * Probe each possible exact path with its original spelling so the
 * filesystem decides case sensitivity and a file beside the source wins
 * over the same file in the build folder. Backups can occur in either folder.
 */
export const auxFilesOf = Effect.fn('housekeeping.auxFilesOf')(function* (
  sources: readonly string[],
  buildFolder: string | undefined,
) {
  const [first] = sources;
  if (first === undefined) return new Set<string>();
  const dir = path.dirname(first);
  const fs = yield* FileSystem.FileSystem;
  const key = (name: string) => name.normalize().toUpperCase();
  const listings = yield* Effect.forEach(
    buildFolder === undefined || path.resolve(buildFolder) === dir
      ? [dir]
      : [dir, buildFolder],
    (folder) =>
      fs.readDirectory(folder).pipe(
        // A build that wrote nothing leaves no folder to list.
        Effect.catchIf(meansAbsent, () => Effect.succeed([])),
        Effect.map((names) => ({
          folder,
          names,
          keys: new Set(names.map(key)),
        })),
      ),
    { concurrency: 2 },
  );
  const isFile = (file: string) =>
    statIfPresent(fs, file).pipe(
      Effect.map((info) => info !== undefined && info.type !== 'Directory'),
    );
  const foldCase =
    process.platform === 'win32' || process.platform === 'darwin'
      ? (name: string) => name.toLowerCase()
      : (name: string) => name;

  const probes = [];
  for (const source of sources) {
    const stem = path.parse(source).name;
    const prefix = foldCase(stem + '.bak');
    const backups = listings.flatMap(({ folder, names }) =>
      names
        .filter((name) => foldCase(name).startsWith(prefix))
        .map((name) => path.join(folder, name)),
    );
    if (backups.length)
      probes.push(Effect.filter(backups, isFile, { concurrency: 16 }));

    for (const ext of AUX_EXTENSIONS) {
      const name = stem + ext;
      const lookup = key(name);
      const candidates = listings
        .filter(({ keys }) => keys.has(lookup))
        .map(({ folder }) => path.join(folder, name));
      if (candidates.length) {
        probes.push(
          Effect.map(Effect.findFirst(candidates, isFile), Option.toArray),
        );
      }
    }
  }

  const matches = yield* Effect.forEach(
    probes,
    (probe) =>
      probe.pipe(
        Effect.catch((error) =>
          logFailure(
            CHANNEL,
            `Could not inspect a preview artifact in ${dir}`,
          )(error).pipe(Effect.as([])),
        ),
      ),
    { concurrency: 8 },
  );
  const files = new Set(matches.flat());
  for (const file of files) {
    yield* Effect.logDebug(`Found file: ${file}`).pipe(withLogChannel(CHANNEL));
  }
  return files;
});
