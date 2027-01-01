// Node imports
import { basename, resolve } from 'node:path';

// Third-party imports
import { Effect, FileSystem, Option } from 'effect';

// Local imports - files recorded by this task
import type { Session } from '@texra-ai/worldline';
import { isPathWithin, meansAbsent } from '@texra-ai/worldline/node';
import type { slackTurn } from './profile.js';

/** The files a turn wrote in Bot's own folder, which its answer carries to
 * the thread: ten at most, each a plain file of up to 8 MiB at the path it
 * was written to, never through a link. */
export const outputFiles = Effect.fn('slack.outputFiles')(function* (
  session: Session,
  turn: ReturnType<typeof slackTurn>,
) {
  const fs = yield* FileSystem.FileSystem;
  const { workspace } = session.roots;
  const files = new Map<string, { name: string; path: string }>();
  if (workspace && turn) {
    for (const edit of turn.edits) {
      if (files.size >= 10) break;
      const path = resolve(workspace, edit);
      if (!isPathWithin(workspace, path)) continue;
      const name = basename(path);
      if (/[\p{C}]/u.test(name)) continue;
      const real = yield* fs
        .realPath(path)
        .pipe(Effect.catchIf(meansAbsent, () => Effect.undefined));
      if (real !== path) continue;
      const info = yield* fs.stat(path);
      const size = Number(info.size);
      if (
        info.type !== 'File' ||
        Option.getOrElse(info.nlink, () => 1n) > 1n ||
        !size ||
        size > 8 * 1024 * 1024
      )
        continue;
      files.set(path, { name, path });
    }
  }
  return [...files.values()];
});
