/**
 * The filesystem primitives the repo must keep that the standard library's
 * `FileSystem` does not provide: crash-safe replace, and a workspace text
 * file read and written as an editor holds it.
 * Directory listings add policy over `FileSystem` operations. Recorded run
 * paths also need metadata without a process filesystem in scope.
 *
 * Nothing here re-implements an operation `FileSystem` already has — an
 * append, for instance, is `fs.writeFile(path, data, { flag: 'a' })` and gets
 * no wrapper. The Node calls made here (a native `realPath`, the
 * `write-file-atomic` package and the metadata probes) classify their errno
 * as `@effect/platform-node` does.
 */

// Node imports
import { randomUUID } from 'node:crypto';
import * as nodeFs from 'node:fs/promises';
import * as nodePath from 'node:path';

// Third-party imports
import * as NodeFileSystem from '@effect/platform-node/NodeFileSystem';
import * as NodePath from '@effect/platform-node/NodePath';
import {
  Effect,
  FileSystem,
  Layer,
  Path,
  PlatformError,
  Predicate,
} from 'effect';

import writeFileAtomicLib from 'write-file-atomic';

import { withLogChannel } from '@logger/effectLog';
import { meansAbsent } from './fsEntryExists';

const CHANNEL = 'fsDurability';

const MODULE = 'FsDurability';

/**
 * `@effect/platform-node`'s errno classification for direct Node calls.
 */
const SYSTEM_ERROR_TAGS: Readonly<
  Record<string, PlatformError.SystemErrorTag>
> = {
  ENOENT: 'NotFound',
  EACCES: 'PermissionDenied',
  EPERM: 'PermissionDenied',
  EEXIST: 'AlreadyExists',
  EISDIR: 'BadResource',
  ENOTDIR: 'BadResource',
  ELOOP: 'BadResource',
  EBUSY: 'Busy',
  ENOTEMPTY: 'DirectoryNotEmpty',
};

function systemErrorFrom(
  method: string,
  target: string,
  cause: unknown,
): PlatformError.PlatformError {
  const code =
    Predicate.hasProperty(cause, 'code') && typeof cause.code === 'string'
      ? cause.code
      : undefined;
  return PlatformError.systemError({
    _tag: (code && SYSTEM_ERROR_TAGS[code]) || 'Unknown',
    module: MODULE,
    method,
    pathOrDescriptor: target,
    syscall:
      Predicate.hasProperty(cause, 'syscall') &&
      typeof cause.syscall === 'string'
        ? cause.syscall
        : undefined,
    cause,
  });
}

/**
 * Node's `FileSystem`, with `realPath` as one native realpath(3) call and
 * writes that finish once started.
 *
 * `@effect/platform-node` resolves a POSIX path with Node's JavaScript
 * `fs.realpath`, which runs one `lstat` per path segment (Windows already
 * gets the native call); the native call answers the same in one syscall.
 * Its errors classify as the library's do.
 *
 * The library's `writeFile` hands Node the fiber's abort signal, and Node
 * opens the file truncating before it checks that signal again: a write
 * interrupted during the open leaves the file empty, holding neither the
 * old content nor the new. Every write here is uninterruptible instead, so
 * a stop arriving mid-write waits for the bytes to land. `writeFileString`
 * is built on `writeFile` and gets the same.
 */
const nodeFileSystemLayer: Layer.Layer<FileSystem.FileSystem> = Layer.effect(
  FileSystem.FileSystem,
  Effect.map(FileSystem.FileSystem, (fs) =>
    FileSystem.make({
      ...fs,
      writeFile: (target, data, options) =>
        Effect.uninterruptible(fs.writeFile(target, data, options)),
      realPath: (target) =>
        Effect.tryPromise({
          try: () => nodeFs.realpath(target),
          catch: (cause) => systemErrorFrom('realPath', target, cause),
        }),
    }),
  ),
).pipe(Layer.provide(NodeFileSystem.layer));

/**
 * Node's file services: `FileSystem` (with the one-call native `realPath`
 * and uninterruptible writes) and `Path`. The process platform, the JSON and credential stores and the
 * hosts' own reads all provide this one layer.
 */
export const nodeFileServices: Layer.Layer<FileSystem.FileSystem | Path.Path> =
  Layer.mergeAll(nodeFileSystemLayer, NodePath.layer);

/**
 * Crash-safe replace, delegated to `write-file-atomic` rather than
 * re-derived: it stages under a name
 * unique across processes and threads, fsyncs, preserves an existing
 * target's mode and ownership, and resolves the target's real path so a
 * symlinked target is replaced where it points. For durable state a torn
 * file would make unreadable on resume. A workspace file is replaced through
 * its own view instead ({@link writeEditorText}), which keeps it confined.
 */
export const writeFileAtomic = Effect.fn('fsDurability.writeFileAtomic')(
  function* (target: string, data: Uint8Array) {
    yield* Effect.tryPromise({
      try: () => writeFileAtomicLib(target, Buffer.from(data)),
      catch: (cause) => systemErrorFrom('writeFileAtomic', target, cause),
    });
  },
);

/** A raw metadata probe reports the entry at the path, including a link. */
function entryTypeOf(
  entry: Awaited<ReturnType<typeof nodeFs.lstat>>,
): FileSystem.File.Type {
  if (entry.isSymbolicLink()) return 'SymbolicLink';
  if (entry.isFile()) return 'File';
  if (entry.isDirectory()) return 'Directory';
  if (entry.isBlockDevice()) return 'BlockDevice';
  if (entry.isCharacterDevice()) return 'CharacterDevice';
  if (entry.isFIFO()) return 'FIFO';
  if (entry.isSocket()) return 'Socket';
  return 'Unknown';
}

/**
 * The entry type and size at `target`, `lstat` first and then `stat` when the
 * entry is a link: a link that resolves reports its target's type and size,
 * and a dangling or circular one reports the link itself.
 *
 * Absence is not recovered here; the caller decides what a missing path
 * means.
 */
export const entryMetadataAt = Effect.fn('fsDurability.entryMetadataAt')(
  function* (target: string) {
    const link = yield* Effect.tryPromise({
      try: () => nodeFs.lstat(target),
      catch: (cause) => systemErrorFrom('entryMetadataAt', target, cause),
    });
    const stats = link.isSymbolicLink()
      ? // A dangling link (its target absent) or a circular one (ELOOP) has no
        // target to describe, so report the link's own metadata.
        yield* Effect.tryPromise({
          try: () => nodeFs.stat(target),
          catch: (cause) => systemErrorFrom('entryMetadataAt', target, cause),
        }).pipe(
          Effect.catchIf(
            (error) =>
              meansAbsent(error) ||
              (Predicate.hasProperty(error.reason.cause, 'code') &&
                error.reason.cause.code === 'ELOOP'),
            () => Effect.succeed(link),
          ),
        )
      : link;
    return { type: entryTypeOf(stats), size: stats.size };
  },
);

const readListedEntry = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  target: string,
  { name, type }: FileSystem.DirectoryEntry,
) =>
  type === 'Unknown'
    ? Effect.map(
        fs.lstat(path.join(target, name)),
        (info) => [name, info.type] as const,
      )
    : Effect.succeed([name, type] as const);

/**
 * The entries of `target` with the type of each, as the listing reports it:
 * a symlink is `SymbolicLink`, never what it points at, so the deletion and
 * containment walkers can refuse to follow it. Only an entry the listing
 * leaves `Unknown` is `lstat`ed, and a probe that fails fails the listing.
 */
export const readDirectoryTyped = Effect.fn('fsDurability.readDirectoryTyped')(
  function* (target: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = yield* fs.readDirectoryEntries(target);
    return yield* Effect.forEach(entries, (entry) =>
      readListedEntry(fs, path, target, entry),
    );
  },
);

/**
 * `readDirectoryTyped` for listings that must survive one bad entry: an entry
 * whose type cannot be read is dropped with a warning naming it and the
 * reason, instead of failing the whole directory.
 *
 * The listing comes from `readdir(..., { withFileTypes: true })`, so each
 * entry brings its own type and needs no second syscall. That is also what
 * keeps a directory that is readable but not searchable (`r--` on Unix)
 * listed: a probe would fail `EACCES` on every entry, and the tree would
 * render empty though its names are readable. Only an entry whose
 * dirent type the platform left `Unknown` is probed, and only that probe's
 * failure costs a row. The strict form stays with the containment and
 * deletion walkers, where a refused answer is the safe one.
 */
export const readDirectoryTypedTolerant = Effect.fn(
  'fsDurability.readDirectoryTypedTolerant',
)(function* (target: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* fs.readDirectoryEntries(target);
  const rows = yield* Effect.forEach(
    entries,
    (entry) =>
      readListedEntry(fs, path, target, entry).pipe(
        Effect.catch((error) =>
          Effect.logWarning(
            `Skipping ${path.join(target, entry.name)}: its entry type could not be read (${error.reason._tag}).`,
          ).pipe(withLogChannel(CHANNEL), Effect.as(undefined)),
        ),
      ),
    { concurrency: 'unbounded' },
  );
  return rows.filter(Predicate.isNotUndefined);
});

/**
 * A text file as an editor holds it: `text` has every line ending as LF and
 * keeps a leading BOM, and `crlf` says whether the file writes its line
 * endings as CRLF, which {@link writeEditorText} restores.
 */
export interface EditorText {
  readonly text: string;
  readonly crlf: boolean;
}

/**
 * The file's bytes decoded as UTF-8, as an editor holds them
 * ({@link EditorText}). `FileSystem.readFileString` is not this: it decodes
 * through a `TextDecoder`, which drops a leading UTF-8 BOM, and the editor
 * then writes its buffer back without it.
 *
 * The caller passes the filesystem it reads from, so a rooted view answers for
 * the paths inside its root and the process filesystem answers for the rest.
 */
export const readEditorText = (
  fs: FileSystem.FileSystem,
  target: string,
): Effect.Effect<EditorText, PlatformError.PlatformError> =>
  fs.readFile(target).pipe(
    Effect.map((bytes) => {
      const raw = Buffer.from(bytes).toString('utf-8');
      return { text: raw.replaceAll('\r\n', '\n'), crlf: raw.includes('\r\n') };
    }),
  );

/** The text of {@link readEditorText}, for a reader that writes nothing back. */
export const readNormalizedFile = (
  fs: FileSystem.FileSystem,
  target: string,
): Effect.Effect<string, PlatformError.PlatformError> =>
  readEditorText(fs, target).pipe(Effect.map((file) => file.text));

/**
 * Make the file at `target` hold `text`, an editor's LF text: written with
 * CRLF line endings when the file it replaces had them (`existing`, as
 * {@link readEditorText} read it; `null` for a new file, whose directory
 * exists). The text is staged beside the file and renamed over it through
 * `fs`, so a write that fails partway leaves the file as it was, a rooted
 * view confines the file's real path as well as the one named, and an
 * existing file is replaced where a symlink points, with the mode it had.
 *
 * Every write of a workspace file on someone's word goes through this: an
 * approved edit of a run and a person's save. The caller holds the file's
 * write lane around its read and this write.
 */
export const writeEditorText = Effect.fn('fsDurability.writeEditorText')(
  function* (
    fs: FileSystem.FileSystem,
    target: string,
    text: string,
    existing: EditorText | null,
  ) {
    const real = existing === null ? target : yield* fs.realPath(target);
    const mode =
      existing === null ? undefined : (yield* fs.stat(real)).mode & 0o7777;
    const staged = nodePath.join(
      nodePath.dirname(real),
      `.${nodePath.basename(real)}.${randomUUID()}.tmp`,
    );

    yield* fs
      .writeFile(
        staged,
        Buffer.from(
          existing?.crlf ? text.replaceAll('\n', '\r\n') : text,
          'utf-8',
        ),
      )
      .pipe(
        Effect.andThen(
          mode === undefined ? Effect.void : fs.chmod(staged, mode),
        ),
        Effect.andThen(fs.rename(staged, real)),
        Effect.onError(() =>
          fs.remove(staged, { force: true }).pipe(
            Effect.ignore({
              log: 'Warn',
              message: `A staged file stays behind: ${staged}`,
            }),
          ),
        ),
        Effect.uninterruptible,
      );
  },
);
