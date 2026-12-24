/**
 * The one credential store of every host process: `secrets/` under the
 * storage root (TeXRA's `~/.texra`), a directory only the user can open
 * (0700) holding one file per key (0600). The protection is the file mode,
 * not keychain encryption, which is what lets a background service read the
 * keys a window saved.
 *
 * One file per key is what makes several processes safe without a lock:
 * a write replaces its own key's file by an atomic rename and reads no other
 * key, so two processes saving different keys cannot lose each other's
 * write, and two saving the same key leave the later one, as one process
 * would. Reads open the file each time, so they always see the current
 * value.
 */
import path from 'node:path';

import {
  Clock,
  Deferred,
  Effect,
  FileSystem,
  Option,
  type PlatformError,
  Result,
  Schedule,
  Stream,
} from 'effect';

import { SecretsFailed } from '@texra-ai/llm';
import { withLogChannel } from '@logger/effectLog';
import type { CredentialStore } from '@texra-ai/llm';
import { nodeFileServices } from '@utils/files/fsDurability';
import { sha256Hex } from '@utils/core/idHash';
import { meansAbsent } from '@utils/files/fsEntryExists';
import { IS_WINDOWS } from '@utils/system/platformPaths';
import { toErrorMessage } from '@utils/errors/errorMessage';
import {
  type PerKeyLane,
  type PerKeyLanes,
  withPerKeyLane,
} from '@utils/core/perKeyQueue';

const DIRECTORY_MODE = 0o700;
const FILE_MODE = 0o600;
/** This prefix cannot occur in an encoded key: a percent escape has two
 *  hexadecimal digits. */
const STAGED_PREFIX = '%staged-';
/** A watcher can see only the temporary directory's name. Identify its
 *  target without increasing the length of a key's filename. */
const stagingPrefix = (key: string) => STAGED_PREFIX + sha256Hex(key);
/** A write takes milliseconds, so a staging directory this old belongs to a
 *  process that died inside one. */
const STALE_STAGING_MS = 60_000;

/**
 * Restart schedule for an `fs.watch` stream: up to 5 retries, 1 s doubling,
 * and only for `Unknown` platform errors (a missing or denied directory will
 * not fix itself, so those end the stream).
 */
const fileWatchRetrySchedule = Schedule.exponential('1 second').pipe(
  Schedule.upTo({ times: 5 }),
  Schedule.while(
    ({ input }: { readonly input: PlatformError.PlatformError }) =>
      input.reason._tag === 'Unknown',
  ),
);

/** One lane per key file, so this process's writes of one key keep their
 *  call order. */
const keyLanes: PerKeyLanes<string> = new Map<string, PerKeyLane>();

/** The file name of `key`: its URI encoding, which names every key. */
const fileNameOf = (key: string): string =>
  encodeURIComponent(key).replace(/^\./, '%2E');

/** Interpret a directory entry before announcing or listing it as a key. */
function keyFromFileName(
  directory: string,
  name: string,
): Effect.Effect<Result.Result<string, 'staged' | 'invalid'>> {
  if (name.startsWith(STAGED_PREFIX))
    return Effect.succeed(Result.fail('staged'));
  return Effect.gen(function* () {
    const decoded = Result.try({
      try: () => {
        const key = decodeURIComponent(name);
        return key !== '' && fileNameOf(key) === name ? key : undefined;
      },
      catch: toErrorMessage,
    });
    if (Result.isSuccess(decoded) && decoded.success !== undefined)
      return Result.succeed(decoded.success);
    yield* Effect.logWarning(
      `Invalid credential filename ${JSON.stringify(name)} in ${directory}: ${Result.isFailure(decoded) ? decoded.failure : 'expected an encoded key'}.`,
    );
    return Result.fail('invalid' as const);
  });
}

/** A credential store operation's failure at `directory`. */
function failure(
  directory: string,
  action: 'read' | 'write',
  cause: unknown,
): SecretsFailed {
  return new SecretsFailed({
    message: `Could not ${action} the credential store at ${directory}: ${toErrorMessage(cause)}`,
    cause,
  });
}

/**
 * Windows refuses a rename while another handle holds either file open: a
 * process reading the key after a change, or a scanner on the file just
 * staged. The handle closes within milliseconds, so the rename is tried
 * again; elsewhere the same error is a real denial.
 */
const heldOpenOnWindows = (error: PlatformError.PlatformError): boolean =>
  IS_WINDOWS &&
  (error.reason._tag === 'PermissionDenied' || error.reason._tag === 'Busy');

const storedKeys = (directory: string) =>
  FileSystem.FileSystem.use((fs) => fs.readDirectory(directory)).pipe(
    Effect.catchIf(meansAbsent, () => Effect.succeed([])),
    Effect.mapError((cause) => failure(directory, 'read', cause)),
    Effect.flatMap((names) =>
      Effect.filterMapEffect(names, (name) => keyFromFileName(directory, name)),
    ),
  );

/** Remove the credentials that writes cut short by a crash left staged. */
const removeStaleStaging = Effect.fn('fileSecrets.removeStaleStaging')(
  function* (fs: FileSystem.FileSystem, directory: string) {
    const stale = (yield* Clock.currentTimeMillis) - STALE_STAGING_MS;
    const names = yield* fs.readDirectory(directory);
    // Another process can finish or remove a staged write between the listing
    // and the stat.
    yield* Effect.forEach(
      names.filter((name) => name.startsWith(STAGED_PREFIX)),
      (name) =>
        Effect.gen(function* () {
          const staging = path.join(directory, name);
          const { mtime } = yield* fs.stat(staging);
          if (Option.exists(mtime, (at) => at.getTime() < stale))
            yield* fs.remove(staging, { recursive: true, force: true });
        }).pipe(Effect.catchIf(meansAbsent, () => Effect.void)),
      { discard: true },
    );
  },
);

/**
 * A host's handle on the credential directory. `onChanged` is told "re-read
 * this key" after every write of this handle: the process's store announces
 * it (`credentialChanged`, `Secrets.announcing`), as
 * {@link FileSecrets.watch} does every other process's.
 */
export class FileSecrets implements CredentialStore {
  private readonly directory: string;
  private readonly onChanged: (key: string) => Effect.Effect<void>;

  constructor(
    directory: string,
    onChanged: (key: string) => Effect.Effect<void>,
  ) {
    this.directory = directory;
    this.onChanged = onChanged;
  }

  get(key: string): Effect.Effect<string | undefined, SecretsFailed> {
    return FileSystem.FileSystem.use((fs) =>
      fs.readFileString(this.fileOf(key)),
    ).pipe(
      Effect.catchIf(meansAbsent, () => Effect.undefined),
      Effect.mapError((cause) => failure(this.directory, 'read', cause)),
      Effect.provide(nodeFileServices),
    );
  }

  set(key: string, value: string): Effect.Effect<void, SecretsFailed> {
    const { directory } = this;
    const file = this.fileOf(key);
    return this.mutate(
      key,
      Effect.fnUntraced(function* (fs) {
        yield* fs.makeDirectory(directory, {
          recursive: true,
          mode: DIRECTORY_MODE,
        });
        yield* Effect.acquireUseRelease(
          fs.makeTempDirectory({ directory, prefix: stagingPrefix(key) }),
          (staging) => {
            const staged = path.join(staging, 'value');
            // Write on the destination's filesystem, then replace the key's
            // directory entry in one rename. The bytes reach the disk first:
            // after a power loss the entry must not name an empty file.
            return fs.open(staged, { flag: 'w', mode: FILE_MODE }).pipe(
              Effect.flatMap((file) =>
                Effect.andThen(file.writeAll(Buffer.from(value)), file.sync),
              ),
              Effect.scoped,
              Effect.andThen(
                fs.rename(staged, file).pipe(
                  Effect.retry({
                    schedule: Schedule.exponential('10 millis'),
                    times: 6,
                    while: heldOpenOnWindows,
                  }),
                ),
              ),
              Effect.uninterruptible,
            );
          },
          (staging) =>
            fs.remove(staging, { recursive: true, force: true }).pipe(
              Effect.ignore({
                log: 'Warn',
                message: `A credential staging directory stays behind: ${staging}`,
              }),
            ),
        );
      }),
    );
  }

  delete(key: string): Effect.Effect<void, SecretsFailed> {
    return this.mutate(key, (fs) =>
      fs.remove(this.fileOf(key), { force: true }),
    );
  }

  /** A stray filename is warned about and left out of the key listing. */
  listStoredKeys(): Effect.Effect<readonly string[], SecretsFailed> {
    return storedKeys(this.directory).pipe(
      Effect.provide(nodeFileServices),
      withLogChannel('secrets'),
    );
  }

  /**
   * `announce` every key another process writes under `directory`, for as
   * long as the caller's fiber runs, after removing what a crashed write left
   * staged there. Reconcile existing keys when each
   * watch is installed, then announce individual file changes. A failed
   * watch retries with backoff before reporting that it stopped.
   */
  static watch<R>(
    directory: string,
    announce: (key: string) => Effect.Effect<void, never, R>,
  ): Effect.Effect<void, never, FileSystem.FileSystem | R> {
    const stopped = (reason: string) =>
      Effect.logWarning(
        `Stopped watching ${directory}: keys another process saves apply here after a restart (${reason})`,
      );
    const reconcile = (staging?: string) =>
      storedKeys(directory).pipe(
        Effect.flatMap((keys) =>
          Effect.forEach(
            keys,
            (key) =>
              staging === undefined || staging.startsWith(stagingPrefix(key))
                ? announce(key)
                : Effect.void,
            { discard: true },
          ),
        ),
        Effect.catch((error) => Effect.logWarning(error.message)),
      );
    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      yield* fs.makeDirectory(directory, {
        recursive: true,
        mode: DIRECTORY_MODE,
      });
      yield* removeStaleStaging(fs, directory).pipe(
        Effect.ignore({
          log: 'Warn',
          message: `Could not remove old credential staging in ${directory}`,
        }),
      );
      // Each subscription (including a retry) lists the keys after the
      // filesystem has installed its watcher and can buffer events.
      const changes = Stream.unwrap(
        Effect.gen(function* () {
          const ready = yield* Deferred.make<void>();
          return fs
            .watch(directory, {
              onReady: () => {
                Deferred.doneUnsafe(ready, Effect.void);
              },
            })
            .pipe(
              Stream.mergeEffect(
                Deferred.await(ready).pipe(Effect.andThen(reconcile())),
              ),
            );
        }),
      );
      yield* changes.pipe(
        Stream.retry(fileWatchRetrySchedule),
        Stream.runForEach((event) => {
          const name = path.basename(event.path);
          return keyFromFileName(directory, name).pipe(
            Effect.flatMap((entry) => {
              if (Result.isSuccess(entry)) return announce(entry.success);
              // Reporting every key here turns a token rotation into an
              // unrelated API-key change, which can start another refresh.
              return entry.failure === 'staged' ? reconcile(name) : Effect.void;
            }),
          );
        }),
      );
    }).pipe(
      Effect.catchCause((cause) => stopped(toErrorMessage(cause))),
      withLogChannel('secrets'),
    );
  }

  private fileOf(key: string): string {
    return path.join(this.directory, fileNameOf(key));
  }

  /**
   * One write of one key, in this process's call order for that key. The
   * commit survives a cancelled caller; `onChanged` runs on every exit,
   * because a commit that landed still exits as interrupted when its caller
   * was cancelled.
   */
  private mutate(
    key: string,
    write: (
      fs: FileSystem.FileSystem,
    ) => Effect.Effect<void, PlatformError.PlatformError>,
  ): Effect.Effect<void, SecretsFailed> {
    return withPerKeyLane(
      keyLanes,
      this.fileOf(key),
    )(FileSystem.FileSystem.use(write)).pipe(
      Effect.mapError((cause) => failure(this.directory, 'write', cause)),
      Effect.ensuring(Effect.suspend(() => this.onChanged(key))),
      Effect.provide(nodeFileServices),
    );
  }
}

/** The credential directory under a storage root. */
export function secretsDirectory(storageRoot: string): string {
  return path.join(storageRoot, 'secrets');
}
