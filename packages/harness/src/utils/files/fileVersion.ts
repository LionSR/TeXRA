import { Clock, Effect, type FileSystem, Option } from 'effect';

/** How recent a modification leaves a file's version unknown. */
const RACY_MS = 2_000;

/**
 * A name for what `file` holds, from its path and the inode, size and
 * modification time `info` reads: what was read under one name still holds
 * while the file keeps it. Undefined where the name could not be trusted,
 * and the file is read again: git's racy rule, since a file modified within
 * RACY_MS of now may be written again under the same (rounded) time and
 * size, and a file system that gives no time.
 */
export const fileVersion = Effect.fnUntraced(function* (
  file: string,
  info: FileSystem.File.Info,
) {
  const mtime = Option.getOrUndefined(info.mtime)?.getTime();
  return mtime !== undefined &&
    (yield* Clock.currentTimeMillis) - mtime > RACY_MS
    ? `${file}\0${Option.getOrElse(info.ino, () => '')}\0${info.size}\0${mtime}`
    : undefined;
});
