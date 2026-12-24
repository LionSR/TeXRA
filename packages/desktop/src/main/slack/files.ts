// Node imports
import { hash } from 'node:crypto';
import { basename, resolve } from 'node:path';

// Third-party imports
import { Effect, FileSystem, Option } from 'effect';

// Local imports - files recorded by this task
import type { Session } from '@texra-ai/worldline';
import { isPathWithin, meansAbsent } from '@texra-ai/worldline/node';
import type { SelectedRunSchema } from '@texra-ai/worldline/schemas';
import type { SlackButton } from '@cloud/slack';
import type { slackTurn } from './profile.js';
import { SlackFailed } from './relay.js';

/** Recreate the offers from the same turn's edits on a click. Slack supplies
 * neither a path nor file bytes. A file changed since the offer needs a
 * new offer, and only the clicked file leaves the computer. */
export const outputFiles = Effect.fn('slack.outputFiles')(function* (
  session: Session,
  run: typeof SelectedRunSchema.Type,
  turn: ReturnType<typeof slackTurn>,
) {
  const fs = yield* FileSystem.FileSystem;
  const { workspace } = session.roots;
  const offers: SlackButton[] = [];
  const files = new Map<string, { name: string; path: string; size: number }>();
  if (workspace && turn) {
    for (const edit of turn.edits) {
      if (offers.length >= 10) break;
      const path = resolve(workspace, edit);
      if (!isPathWithin(workspace, path)) continue;
      const name = basename(path);
      if (name.length > 68 || /[\p{C}]/u.test(name)) continue;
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
      const version = hash(
        'sha256',
        JSON.stringify([
          run.historyId,
          run.runId,
          run.createdAt,
          turn.event,
          path,
          size,
          Option.getOrNull(info.mtime),
        ]),
        'hex',
      );
      const value = `file:${turn.event}:${version}`;
      if (files.has(value)) continue;
      offers.push({ label: `Send ${name}`, value });
      files.set(value, { name, path, size });
    }
  }
  return {
    offers,
    read: Effect.fn('slack.readOutput')(function* (value: string) {
      const file = files.get(value);
      if (!file) return;
      const bytes = yield* fs.readFile(file.path);
      if (bytes.byteLength !== file.size)
        return yield* new SlackFailed({
          message: 'This file changed. Ask TeXRA for a new copy.',
        });
      return { name: file.name, bytes };
    }),
  };
});
