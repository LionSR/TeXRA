/**
 * The filesystem primitives the repo must keep that the standard library's
 * `FileSystem` does not provide: crash-safe replace, and a workspace text
 * file read and written as an editor holds it.
 * Directory listings add policy over `FileSystem` operations.
 *
 * Nothing here re-implements an operation `FileSystem` already has — an
 * append, for instance, is `fs.writeFile(path, data, { flag: 'a' })` and gets
 * no wrapper. The Node calls made here (a native `realPath` and the
 * `write-file-atomic` package) classify their errno as
 * `@effect/platform-node` does.
 */

// Node imports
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
import { countLines } from '@utils/text/stringUtils';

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

// Keep the directory order even when the few unknown types finish out of
// order. Ordinary entries need no effect, probe or fiber of their own.
const listedEntries = Effect.fnUntraced(function* (target: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* fs.readDirectoryEntries(target);
  const rows: (readonly [string, FileSystem.File.Type])[] = [];
  const probes = [];
  for (const [index, { name, type }] of entries.entries()) {
    if (type !== 'Unknown') {
      rows[index] = [name, type];
      continue;
    }
    const file = path.join(target, name);
    probes.push({
      file,
      resolve: Effect.map(fs.lstat(file), (info) => {
        rows[index] = [name, info.type];
      }),
    });
  }
  return { rows, probes };
});

/**
 * The entries of `target` with the type of each, as the listing reports it:
 * a symlink is `SymbolicLink`, never what it points at, so the deletion and
 * containment walkers can refuse to follow it. Only an entry the listing
 * leaves `Unknown` is `lstat`ed, and a probe that fails fails the listing.
 */
export const readDirectoryTyped = Effect.fn('fsDurability.readDirectoryTyped')(
  function* (target: string) {
    const { rows, probes } = yield* listedEntries(target);
    for (const probe of probes) yield* probe.resolve;
    return rows;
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
  const { rows, probes } = yield* listedEntries(target);
  if (!probes.length) return rows;
  yield* Effect.forEach(
    probes,
    ({ file, resolve }) =>
      Effect.catch(resolve, (error) =>
        Effect.logWarning(
          `Skipping ${file}: its entry type could not be read (${error.reason._tag}).`,
        ).pipe(withLogChannel(CHANNEL)),
      ),
    { concurrency: 'unbounded', discard: true },
  );
  // A probe that failed left its position empty.
  return rows.filter(Predicate.isNotUndefined);
});

/**
 * A text file as an editor holds it: `text` has every line ending as LF and
 * keeps a leading BOM, and `crlf` says whether most of the file's line
 * endings are CRLF, which {@link writeEditorText} then writes for every line.
 */
export interface EditorText {
  readonly text: string;
  readonly crlf: boolean;
}

/** `raw` with LF line endings, and how many were CRLF. */
const normalizeLineEndings = (raw: string) => {
  const text = raw.replaceAll(/\r\n/g, '\n');
  return { text, crlfCount: raw.length - text.length };
};

/**
 * The file's bytes decoded as UTF-8, as an editor holds them
 * ({@link EditorText}). `FileSystem.readFileString` is not this: it decodes
 * through a `TextDecoder`, which drops a leading UTF-8 BOM, and the editor
 * then writes its buffer back without it. A file that is not valid UTF-8
 * fails: its text written back would lose every byte that did not decode.
 *
 * The caller passes the filesystem it reads from, so a rooted view answers for
 * the paths inside its root and the process filesystem answers for the rest.
 */
export const readEditorText = (
  fs: FileSystem.FileSystem,
  target: string,
): Effect.Effect<EditorText, PlatformError.PlatformError> =>
  fs.readFile(target).pipe(
    Effect.flatMap((bytes) =>
      Effect.try({
        try: () =>
          new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
            bytes,
          ),
        catch: (cause) =>
          PlatformError.systemError({
            _tag: 'InvalidData',
            module: 'FileSystem',
            method: 'readEditorText',
            pathOrDescriptor: target,
            description:
              'the file is not valid UTF-8, so it cannot be edited as text. Convert it to UTF-8 first',
            cause,
          }),
      }),
    ),
    Effect.map((raw) => {
      const { text, crlfCount } = normalizeLineEndings(raw);
      // Only a writer needs the prevailing line ending. An unterminated
      // last line casts no vote.
      const crlf =
        crlfCount > 0 &&
        crlfCount * 2 > countLines(text) - Number(!text.endsWith('\n'));
      return { text, crlf };
    }),
  );

/** The text of {@link readEditorText}, for a reader that writes nothing back:
 *  bytes that are not UTF-8 read as replacement characters. */
export const readNormalizedFile = (
  fs: FileSystem.FileSystem,
  target: string,
): Effect.Effect<string, PlatformError.PlatformError> =>
  fs
    .readFile(target)
    .pipe(
      Effect.map(
        (bytes) =>
          normalizeLineEndings(
            Buffer.from(
              bytes.buffer,
              bytes.byteOffset,
              bytes.byteLength,
            ).toString('utf-8'),
          ).text,
      ),
    );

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
      `.${nodePath.basename(real)}.${crypto.randomUUID()}.tmp`,
    );

    yield* fs
      .writeFile(
        staged,
        Buffer.from(
          existing?.crlf ? text.replaceAll('\n', '\r\n') : text,
          'utf-8',
        ),
        // Created with the file's mode, so its text is never readable more
        // widely; the umask can narrow that, which the chmod then corrects.
        mode === undefined ? {} : { mode },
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
