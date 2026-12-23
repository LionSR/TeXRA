/**
 * An agent's memory: two folders of Markdown notes that outlast a
 * conversation, one the person's own across every project and one the
 * project's. They are ordinary files. A run reads and writes them with its
 * file tools, as it does any other file, and the only thing
 * the harness does with them is show each folder's index, `MEMORY.md`, in
 * the system text of every step, so what was written reaches the next
 * request and the next conversation without a tool call.
 */

// Node imports
import * as path from 'node:path';

// Third-party imports
import { Effect, FileSystem } from 'effect';

// Local imports
import { WORKSPACE_STORAGE_LAYOUT } from '@common/storage/storageLayout';
import { withLogChannel } from '@logger/effectLog';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { readNormalizedFile } from '@utils/files/fsDurability';
import { meansAbsent } from '@utils/files/fsEntryExists';
import { appendHead } from '@utils/text/appendTail';

/** The file of a memory folder a step shows its model. */
const MEMORY_INDEX = 'MEMORY.md';

/**
 * How much of one index a step shows. The text is sent with every request,
 * so it is bounded however long the file grows: about four thousand tokens,
 * cut at a line.
 */
const MEMORY_INDEX_MAX_CHARS = 16_000;

/**
 * The tools that read and write a note. A step that offers none of them has
 * no memory: nothing could open a note its index lists. Each is a file tool
 * of the built-ins, which `builtins/builtinPlugins.ts` checks at compile time,
 * so a renamed tool cannot switch memory off unseen.
 */
export const MEMORY_FILE_TOOLS = Object.freeze([
  'read_file',
  'write_file',
  'grep',
  'glob',
  'edit_file',
] as const);

/** One memory folder: where it is, and what belongs in it. */
export interface MemoryFolder {
  readonly path: string;
  readonly label: string;
  readonly holds: string;
}

/** The memory folder of the project stored at `storage`, beside its runs. */
export const projectMemoryDir = (storage: string): string =>
  path.join(storage, WORKSPACE_STORAGE_LAYOUT.memory);

/**
 * The memory folders of the project stored at `roots`: the person's, under
 * the storage root beside their `AGENTS.md` and skills, and the project's,
 * beside its runs. Neither is in the repository, so a cloned project brings
 * none.
 */
export const memoryFolders = (
  roots: Pick<WorkspaceRoots, 'storage' | 'storageRoot'>,
): { readonly user: MemoryFolder; readonly project: MemoryFolder } => ({
  user: {
    path: path.join(roots.storageRoot, WORKSPACE_STORAGE_LAYOUT.memory),
    label: 'User memory',
    holds: 'what is true of the user in every project',
  },
  project: {
    path: projectMemoryDir(roots.storage),
    label: 'Project memory',
    holds: 'what is true of this project',
  },
});

/** `text` cut to the bound at a line, saying so where it was cut. */
const bounded = (text: string): string => {
  if (text.length <= MEMORY_INDEX_MAX_CHARS) return text;
  const cut = text.lastIndexOf('\n', MEMORY_INDEX_MAX_CHARS);
  // An index of one long line is cut at the bound, never inside a character.
  const shown =
    cut > 0 ? text.slice(0, cut) : appendHead('', text, MEMORY_INDEX_MAX_CHARS);
  return `${shown}\n(the rest of this index is not shown: shorten it)`;
};

/**
 * The memory section of a step's system text: how to use the folders, where
 * each one is, and each index as it reads now. The paths are stated here and
 * nowhere else: the section is built again at every step, so a step that
 * turns memory on mid-run, or a run resumed with its storage somewhere else,
 * names the folders as they are now. A folder with no index says
 * so. An index that is there and cannot be read is named with its error, and
 * logged, because a section that silently dropped it would read as a folder
 * the agent never wrote to.
 */
export const memorySection = Effect.fn('memory.section')(function* ({
  user,
  project,
}: ReturnType<typeof memoryFolders>): Effect.fn.Return<
  string,
  never,
  FileSystem.FileSystem
> {
  const folders = [user, project];
  const fs = yield* FileSystem.FileSystem;
  const indexes = yield* Effect.forEach(
    folders,
    ({ path: folder, label }) => {
      const file = path.join(folder, MEMORY_INDEX);
      return readNormalizedFile(fs, file).pipe(
        Effect.map((text) => bounded(text.trim())),
        Effect.catchIf(meansAbsent, () => Effect.succeed('')),
        Effect.catch((error) =>
          Effect.as(
            Effect.logWarning(
              `Cannot read ${file}: ${toErrorMessage(error)}`,
            ).pipe(withLogChannel('memory')),
            `(this index could not be read: ${toErrorMessage(error)})`,
          ),
        ),
        Effect.map(
          (text) =>
            `<memory_index folder="${label}" path="${folder}">\n${
              text === '' ? `(no ${MEMORY_INDEX} yet)` : text
            }\n</memory_index>`,
        ),
      );
    },
    { concurrency: 'unbounded' },
  );
  const folderSummary = folders
    .map(
      ({ label, path: folder, holds }) =>
        `"${label}" (${folder}), for ${holds}`,
    )
    .join('; ');
  return `<memory>
You have ${folders.length} folders of Markdown notes that persist across conversations: ${folderSummary}. They are ordinary files outside the workspace, which your file tools read and write by absolute path. Each folder's current ${MEMORY_INDEX} index is shown below, one line per note. The notes themselves are not shown. Keep them current as you work: when you learn what a later conversation would otherwise have to find out again (a decision and its reason, a convention, where something is kept, what was tried and failed), write it to a note and give it a line in the index, and correct a note you find to be wrong.
${indexes.join('\n')}
</memory>`;
});
