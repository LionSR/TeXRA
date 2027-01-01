import * as path from 'node:path';

import { Effect, FileSystem, Schema } from 'effect';

import { withLogChannel } from '@logger/effectLog';
import { toErrorMessage } from '@utils/errors/errorMessage';

import { readNormalizedFile } from '@utils/files/fsDurability';
import { meansAbsent } from '@utils/files/fsEntryExists';

const CHANNEL = 'agentsMd';

const AGENTS_FILE = 'AGENTS.md';

/** An `AGENTS.md` that is there and could not be read. */
export class AgentsMdUnread extends Schema.TaggedError<AgentsMdUnread>()(
  'AgentsMdUnread',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/**
 * Load the instructions every agent follows: the person's own `AGENTS.md` at
 * `storageRoot`, and the project's at `workspace` (when one is open), which
 * comes last so it reads as the later word.
 *
 * A missing or blank file contributes nothing; every other failure fails the
 * load with the file's path, because a silently absent instructions file reads
 * exactly like one the user never wrote.
 */
export const loadAgentsMd = Effect.fn('agentsMd.loadAgentsMd')(function* (
  workspace: string | undefined,
  storageRoot: string,
): Effect.fn.Return<string, AgentsMdUnread, FileSystem.FileSystem> {
  const fs = yield* FileSystem.FileSystem;
  const read = Effect.fn(function* (root: string, source: string) {
    const file = path.join(root, AGENTS_FILE);
    const content = yield* readNormalizedFile(fs, file).pipe(
      Effect.catchIf(meansAbsent, () => Effect.succeed('')),
      Effect.mapError(
        (error) =>
          new AgentsMdUnread({
            message: `Failed to load ${file}: ${toErrorMessage(error)}`,
            cause: error,
          }),
      ),
    );
    const trimmed = content.trim();
    if (trimmed)
      yield* Effect.logDebug(`Loaded ${source} ${AGENTS_FILE}`).pipe(
        withLogChannel(CHANNEL),
      );
    return trimmed;
  });
  const [own, project] = yield* Effect.all(
    [
      read(storageRoot, 'user'),
      // A workspace that is the storage root itself has one file, not two.
      workspace && path.resolve(workspace) !== path.resolve(storageRoot)
        ? read(workspace, 'workspace')
        : Effect.succeed(''),
    ],
    { concurrency: 'unbounded' },
  );
  if (!own || !project) return own || project;
  return `The user's own instructions, for every project:\n${own}\n\nThis project's instructions, which take precedence where the two disagree:\n${project}`;
});
