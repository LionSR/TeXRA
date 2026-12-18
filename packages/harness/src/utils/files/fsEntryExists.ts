// Third-party imports
import { Effect, FileSystem, PlatformError, Predicate } from 'effect';

/** Check if an error represents "a parent path component is a file, not a directory". */
function isNotADirectoryError(err: unknown): boolean {
  return Predicate.hasProperty(err, 'code') && err.code === 'ENOTDIR';
}

/**
 * Whether a failure means nothing is at the path: it is not there
 * (`ENOENT`), or a parent component is a file rather than a directory
 * (`ENOTDIR`), the two cases Node's own `statSync(path, { throwIfNoEntry:
 * false })` reads as no entry. It answers for the standard library's
 * `PlatformError`, which reports `ENOTDIR` as `BadResource`, and for a bare
 * Node error. Every other failure (`EACCES`, `ELOOP`, `EISDIR`, ...) is not
 * absence and propagates from a caller that recovers only this.
 */
export const meansAbsent = (error: unknown): boolean =>
  PlatformError.isPlatformError(error)
    ? error.reason._tag === 'NotFound' ||
      (error.reason._tag === 'BadResource' &&
        isNotADirectoryError(error.reason.cause))
    : isNotADirectoryError(error) ||
      (Predicate.hasProperty(error, 'code') && error.code === 'ENOENT');

/**
 * Whether a failure means the path is there but this process may not read
 * it: `EACCES` or `EPERM`, which the standard library's `PlatformError`
 * reports as `PermissionDenied`. It answers for that error and for a bare
 * Node error, as {@link meansAbsent} does.
 */
export const meansUnreadable = (error: unknown): boolean =>
  PlatformError.isPlatformError(error)
    ? error.reason._tag === 'PermissionDenied'
    : Predicate.hasProperty(error, 'code') &&
      (error.code === 'EACCES' || error.code === 'EPERM');

/**
 * Whether the stat of an entry a walk just listed failed because the path no
 * longer names something a stat can follow: it vanished in between
 * ({@link meansAbsent}), or any `BadResource` (a link that now loops, say).
 * A walk drops such an entry; any other stat failure is real.
 */
export const listedEntryGone = (error: PlatformError.PlatformError): boolean =>
  meansAbsent(error) || error.reason._tag === 'BadResource';

/**
 * The entry's own type at `target`, or `undefined` when nothing is there, with
 * lstat semantics: a link reports as itself rather than as what it points at,
 * and a dangling one still names an entry.
 *
 * One `lstat`, so a dangling or circular link is still an entry. Only
 * absence ({@link meansAbsent}, `ENOTDIR` included) is recovered; every other
 * failure propagates, so an unreadable entry is never read as a missing one.
 *
 * The caller passes the filesystem it probes with, so a rooted view answers
 * for the paths inside its root and the process filesystem answers for the
 * rest.
 */
export const entryTypeIn = Effect.fn('fsEntryExists.entryTypeIn')(function* (
  fs: FileSystem.FileSystem,
  target: string,
): Effect.fn.Return<
  FileSystem.File.Type | undefined,
  PlatformError.PlatformError
> {
  return yield* fs.lstat(target).pipe(
    Effect.map((info) => info.type),
    Effect.catchIf(meansAbsent, () => Effect.undefined),
  );
});

/**
 * What `target` resolves to, links followed, or `undefined` when nothing is
 * there ({@link meansAbsent}). A dangling link resolves to nothing; every
 * other failure propagates, as in {@link entryTypeIn}.
 */
export const statIfPresent = (
  fs: FileSystem.FileSystem,
  target: string,
): Effect.Effect<
  FileSystem.File.Info | undefined,
  PlatformError.PlatformError
> => fs.stat(target).pipe(Effect.catchIf(meansAbsent, () => Effect.undefined));

/** The canonical path of `target`, or `undefined` when nothing is there
 *  ({@link meansAbsent}); every other failure propagates. */
export const realPathIfPresent = (
  fs: FileSystem.FileSystem,
  target: string,
): Effect.Effect<string | undefined, PlatformError.PlatformError> =>
  fs.realPath(target).pipe(Effect.catchIf(meansAbsent, () => Effect.undefined));

/**
 * Whether `target` names a filesystem entry, with {@link entryTypeIn}'s lstat
 * semantics: a dangling symlink names one, where `FileSystem.exists` (which
 * asks whether the path *resolves*) reads it as absent.
 */
export const entryExists = (
  fs: FileSystem.FileSystem,
  target: string,
): Effect.Effect<boolean, PlatformError.PlatformError> =>
  Effect.map(entryTypeIn(fs, target), (type) => type !== undefined);

/**
 * `FileSystem.exists` with a path whose parent is not a directory (`ENOTDIR`)
 * counted as absent alongside `ENOENT`; the standard library reports that
 * case as `BadResource`. {@link meansAbsent} names ENOTDIR specifically, so
 * an operational failure (`ELOOP`, `EACCES`) still propagates instead of
 * reading as "absent".
 *
 * This probe follows links, so a dangling symlink reads as absent (ENOENT)
 * while a circular one raises ELOOP and propagates, unlike the lstat-backed
 * {@link entryExists}. A
 * caller asking whether a dependency, figure, bibliography or input *file* is
 * unusable wants the follow; a caller asking whether the path names an entry
 * wants `entryExists`.
 *
 * The caller passes the filesystem it probes with, so a rooted view answers
 * for the paths inside its root and the process filesystem answers for the
 * rest.
 */
export const pathExists = (
  fs: FileSystem.FileSystem,
  target: string,
): Effect.Effect<boolean, PlatformError.PlatformError> =>
  fs
    .exists(target)
    .pipe(Effect.catchIf(meansAbsent, () => Effect.succeed(false)));
