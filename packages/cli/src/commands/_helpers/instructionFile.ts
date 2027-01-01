import * as path from 'node:path';

import { Effect, FileSystem } from 'effect';

import { meansAbsent } from '@texra-ai/worldline/node';
import { failUsage } from '@cli/runtime/platform/cliContext';

/**
 * The instruction a run starts from: the `--instruction-file` contents ahead of
 * the inline `--instruction`, with either half omitted when it is empty.
 */
export const resolveFileBackedInstruction = Effect.fn(
  'resolveFileBackedInstruction',
)(function* (instruction: string, file: string | undefined, cwd: string) {
  const inline = instruction.trim();
  const trimmed = file?.trim();
  if (!trimmed) return inline;
  const fs = yield* FileSystem.FileSystem;
  const contents = yield* fs
    .readFileString(path.resolve(cwd, trimmed))
    .pipe(
      Effect.catchIf(meansAbsent, () =>
        failUsage(`--instruction-file: file not found: ${trimmed}`),
      ),
    );
  return [contents.trim(), inline].filter(Boolean).join('\n\n');
});
