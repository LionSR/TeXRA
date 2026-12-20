// Node imports
import { hash } from 'node:crypto';
import { basename, isAbsolute, resolve, sep } from 'node:path';

// Third-party imports
import { Effect, FileSystem, Option } from 'effect';

// Local imports - files recorded by this task
import type { Session } from '@texra-ai/worldline';
import { listRunGeneratedFiles } from '@texra-ai/worldline/host';
import { runDirUnder } from '@texra-ai/worldline/plugins';
import type { SelectedRunSchema } from '@texra-ai/worldline/schemas';
import type { SlackButton } from '@cloud/slack';
import { SlackFailed } from './relay.js';

/** Recreate the offers from the task's files on a click. Slack supplies
 * neither a path nor file bytes. A file changed since the offer needs a
 * new offer, and only the clicked file leaves the computer. */
export const outputFiles = Effect.fn('slack.outputFiles')(function* (
  session: Session,
  run: typeof SelectedRunSchema.Type,
) {
  const fs = yield* FileSystem.FileSystem;
  const { storage, workspace } = session.roots;
  const offers: SlackButton[] = [];
  const files = new Map<string, { name: string; path: string; size: number }>();
  const groups = [
    {
      root: runDirUnder(storage, run.runId),
      entries: yield* listRunGeneratedFiles(run.runId, storage),
    },
    {
      root: workspace,
      entries: yield* session.records.readWorkspaceFiles(run),
    },
  ];
  for (const { root, entries } of groups) {
    if (!root) continue;
    for (const entry of entries) {
      if (offers.length >= 10) break;
      if (
        entry.isDirectory ||
        !entry.size ||
        entry.size > 8 * 1024 * 1024 ||
        isAbsolute(entry.path)
      )
        continue;
      const path = resolve(root, entry.path);
      if (!path.startsWith(root + sep) || (yield* fs.realPath(path)) !== path)
        continue;
      const info = yield* fs.stat(path);
      if (
        info.type !== 'File' ||
        Option.getOrElse(info.nlink, () => 1n) > 1n ||
        Number(info.size) !== entry.size
      )
        continue;
      const value = hash(
        'sha256',
        JSON.stringify([run, path, entry.size, Option.getOrNull(info.mtime)]),
        'hex',
      );
      const name = basename(path);
      if (name.length > 68 || /[\p{C}]/u.test(name)) continue;
      offers.push({ label: `Send ${name}`, value });
      files.set(value, { name, path, size: entry.size });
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
