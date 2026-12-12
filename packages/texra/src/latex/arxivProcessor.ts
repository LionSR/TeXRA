import * as path from 'node:path';
import { createGunzip } from 'node:zlib';
import {
  randomizedExponentialBackoff,
  isTransientHttpStatus,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
import {
  readDirectoryTypedTolerant,
  entryTypeIn,
  removeBestEffort,
} from '@texra-ai/worldline/node';

import * as NodeStream from '@effect/platform-node/NodeStream';
import { extract as extractArxivId } from '@altmetric/identifiers/arxiv';
import {
  Cause,
  Duration,
  Effect,
  Exit,
  FileSystem,
  Option,
  Path,
  PlatformError,
  Schedule,
  Schema,
  Stream,
} from 'effect';
import { Tar } from 'effect/encoding';
import { HttpClient } from 'effect/http';

import type { WorkspaceRoots } from '@texra-ai/worldline';
import { toErrorMessage } from '@texra-ai/worldline/schemas';
import { isLatexFile } from '@texra/shared/latexFileTypes';
import { LatexProgress } from './progress';
import {
  indentLatexFilesInDirectory,
  type IndentLatexResult,
} from './formatter/indentDirectory';
import { resolveLatexFormatter } from './formatter/texFormatter';

// Cover the entire request, including body streaming, while allowing large
// tarballs to complete on a slow link.
const DOWNLOAD_TIMEOUT_MS = 120_000; // 2 min

/** Retries after the first download attempt. */
const DOWNLOAD_RETRIES = 2;

/** How long a tar extraction may run before it is abandoned. */
const EXTRACT_TIMEOUT_MS = 30_000;

/**
 * A source-download failure that ends the retry loop immediately — a 404 or
 * another non-transient HTTP status: retrying cannot change the answer.
 * `downloadArxivSource` also fails with it for the non-download errors
 * (invalid input, no open workspace, a PDF-only submission, extraction or
 * placement failure), which no retry can fix either.
 */
class ArxivSourcePermanentError extends Schema.TaggedError<ArxivSourcePermanentError>()(
  'ArxivSourcePermanentError',
  {
    message: Schema.String,
  },
) {}

/**
 * A failed download attempt worth retrying: a network-level failure, the
 * per-attempt deadline, or a transient HTTP status (408/429/5xx, see
 * {@link isTransientHttpStatus}). Once the retries are exhausted it is the
 * program's failure.
 */
class ArxivSourceTransientError extends Schema.TaggedError<ArxivSourceTransientError>()(
  'ArxivSourceTransientError',
  {
    message: Schema.String,
    cause: Schema.Defect(),
  },
) {}

/** The typed failures of an arXiv source download. */
type ArxivSourceError = ArxivSourcePermanentError | ArxivSourceTransientError;

/** What one download attempt reads: the file it writes and the client. */
type DownloadServices = FileSystem.FileSystem | HttpClient.HttpClient;

/**
 * A filesystem failure is permanent, inside the download attempt or outside
 * it: a failed read, write, rename or format run ends the run, in errno
 * words, since another attempt meets the same disk.
 */
const permanentFsError = (error: PlatformError.PlatformError) =>
  new ArxivSourcePermanentError({
    message: toErrorMessage(error),
  });

const permanentFs = <T, R>(
  effect: Effect.Effect<T, PlatformError.PlatformError, R>,
): Effect.Effect<T, ArxivSourcePermanentError, R> =>
  effect.pipe(Effect.mapError(permanentFsError));

export type ArxivDownloadDestination = 'root' | 'references';

/** Whether a download into `destination` is indented: never the workspace
 *  root, whose existing files the indenter would reformat. */
export const indentsDestination = (
  destination: ArxivDownloadDestination,
): boolean => destination !== 'root';

interface DownloadSourceOptions {
  readonly roots: WorkspaceRoots;
  readonly destination: ArxivDownloadDestination;
  /** The caller's wish; a root download is not indented either way. */
  readonly indent: boolean;
}

const INVALID_ARXIV_INPUT_ERROR =
  'Invalid arXiv ID or URL. Please provide a valid arXiv ID (e.g., 2404.12175) or URL (e.g., https://arxiv.org/abs/2404.12175)';

const PDF_ONLY_SUBMISSION_ERROR =
  'This arXiv paper only has a PDF submission — no LaTeX source is available for download';

/** What auto-indent did to a downloaded source, every outcome named. */
function describeIndent(result: IndentLatexResult): string {
  switch (result.status) {
    case 'formatted':
      return result.failed.length === 0
        ? `Formatted ${result.count} LaTeX files`
        : // One line per summary: each file's reason by its first line; the
          // log keeps the whole message.
          `Formatted ${result.count} LaTeX files; ${result.failed.length} could not be formatted: ${result.failed.map(({ file, reason }) => `${path.basename(file)} (${reason.split('\n', 1)[0]})`).join(', ')}`;
    case 'disabled':
      return 'LaTeX formatting is disabled; the source is left as downloaded';
    case 'missing-config':
      return `LaTeX formatting skipped: its config ${result.configPath} was not found`;
    case 'error':
      return `LaTeX formatting failed: ${toErrorMessage(result.error)}`;
  }
}

const ARXIV_CHANNEL = 'arxivProcessor';

/**
 * The arXiv id `value` names, ignoring surrounding whitespace: a plain id
 * (old or new style), an `arxiv:` id, or an abs or PDF URL; null when it
 * names none. `@altmetric/identifiers` reads every form but a PDF URL, which
 * is rewritten to its abs URL first, and a URL with a query, a fragment or a
 * closing slash (`…/abs/2404.12175?context=cs`, as arXiv's listings link),
 * which are dropped.
 */
function normaliseArxivIdentifier(value: string): string | null {
  const trimmed = value.trim();
  const url = URL.parse(trimmed);
  const address = url?.protocol.startsWith('http')
    ? `${url.origin}${url.pathname.replace(/\/$/, '')}`
    : trimmed;
  const preprocessed = address
    .replace(/^https?:\/\/arxiv\.org\/pdf\//, 'https://arxiv.org/abs/')
    .replace(/\.pdf$/i, '');
  return extractArxivId(preprocessed)[0] ?? null;
}

/** @returns Error message if invalid, null if valid */
export function validateArxivId(input: string): string | null {
  if (!input) return 'arXiv ID or URL is required';
  return normaliseArxivIdentifier(input) ? null : INVALID_ARXIV_INPUT_ERROR;
}

/** A paper's id as a file name (`2404.12175`, `cs_0501072`): an old-style
 *  id carries a slash, which would nest the paper one directory deeper. */
const paperDirName = (id: string): string => id.replaceAll('/', '_');

/** Where the paper `input` names (an id or a URL) lands in a project when
 *  it does not go to the root, relative to the project
 *  (`References/2404.12175`). */
export function arxivReferencesDir(input: string): string {
  return `References/${paperDirName(normaliseArxivIdentifier(input) ?? input)}`;
}

const retryableDownloadFailure = (cause: Cause.Cause<ArxivSourceError>) => {
  const reason = cause.reasons[0];
  return cause.reasons.length === 1 &&
    reason?._tag === 'Fail' &&
    reason.error._tag === 'ArxivSourceTransientError'
    ? reason.error
    : undefined;
};

/**
 * Download `url` to disk, retrying transient failures — network errors,
 * the per-attempt deadline, or 408/429/5xx (see
 * {@link isTransientHttpStatus}) — with exponential backoff. Permanent
 * failures — other 4xx statuses — end the retry loop immediately. Interruption stops both the active attempt and the
 * backoff sleep.
 */
function downloadFile(
  url: string,
  destPath: string,
): Effect.Effect<void, ArxivSourceError, DownloadServices> {
  return downloadFileOnce(url, destPath).pipe(
    // Retry the whole ordinary failure, never a mixed cleanup cause. Effect's
    // typed-error retry otherwise selects one failure and drops its siblings.
    Effect.sandbox,
    Effect.tapError(
      Effect.fnUntraced(function* (cause) {
        // A permanent failure ends the retry unobserved, since it never had
        // retries left to report.
        const error = retryableDownloadFailure(cause);
        if (error === undefined) return;
        const { attempt } = yield* Schedule.CurrentMetadata;
        yield* Effect.logDebug(
          `Download attempt failed (${DOWNLOAD_RETRIES - attempt} retries left): ${error.message}`,
        );
      }),
    ),
    Effect.retry({
      // 1 s doubling, scaled by a uniform factor in [1, 2) so concurrent
      // clients don't retry in lockstep: the window the download had under
      // p-retry's `minTimeout: 1000, randomize: true`.
      schedule: randomizedExponentialBackoff(Duration.seconds(1)),
      times: DOWNLOAD_RETRIES,
      while: (cause) => retryableDownloadFailure(cause) !== undefined,
    }),
    Effect.catch((cause) => Effect.failCause(cause)),
    withLogChannel(ARXIV_CHANNEL),
  );
}

function downloadFileOnce(
  url: string,
  destPath: string,
): Effect.Effect<void, ArxivSourceError, DownloadServices> {
  // The request and the deadline are worth another attempt. A failed write
  // of the file (a full disk, a refused path) is not: the next attempt
  // writes to the same place.
  const downloadError = (cause: Error) => {
    const timedOut = Cause.isTimeoutError(cause);
    return Effect.fail(
      new ArxivSourceTransientError({
        message: timedOut
          ? `Download timed out after ${DOWNLOAD_TIMEOUT_MS} ms`
          : cause.message,
        cause: timedOut ? undefined : cause,
      }),
    );
  };
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const client = yield* HttpClient.HttpClient;
    // The request scope aborts the request however the attempt ends,
    // covering connection establishment and body streaming.
    const response = yield* HttpClient.withScope(client).get(url);

    if (response.status === 404) {
      return yield* new ArxivSourcePermanentError({
        message: 'Source not available for this arXiv ID',
      });
    }

    if (response.status !== 200) {
      const message = `Failed to download: HTTP ${response.status}`;
      return yield* isTransientHttpStatus(response.status)
        ? new ArxivSourceTransientError({ message, cause: response.status })
        : new ArxivSourcePermanentError({ message });
    }

    yield* Stream.run(response.stream, fs.sink(destPath));
  }).pipe(
    // One deadline spans the headers and the body. Closing the scope closes
    // the file handle, then aborts the request.
    Effect.scoped,
    Effect.timeout(Duration.millis(DOWNLOAD_TIMEOUT_MS)),
    Effect.catchTags({
      HttpClientError: downloadError,
      TimeoutError: downloadError,
      PlatformError: (cause) => Effect.fail(permanentFsError(cause)),
    }),
    // Failure and interruption both clean up after the scope closed the
    // file handle, so neither cleanup nor a retry can race its writes (and
    // Windows does not refuse to unlink an open file).
    Effect.onError(() =>
      Effect.flatMap(FileSystem.FileSystem, (fs) =>
        removeBestEffort(fs, [destPath], 'partial download'),
      ),
    ),
  );
}

/** gunzip a byte stream; bytes that are not gzip are a permanent failure. */
const gunzip = NodeStream.pipeThroughDuplex({
  evaluate: () => createGunzip(),
  onError: (cause) =>
    new ArxivSourcePermanentError({ message: toErrorMessage(cause) }),
});

/**
 * The first `count` bytes of `bytes`, fewer when it ends sooner. Chunks are
 * joined until there are enough: a stream may start with a short one.
 */
const firstBytes = <E, R>(
  bytes: Stream.Stream<Uint8Array, E, R>,
  count: number,
): Effect.Effect<Buffer, E, R> =>
  bytes.pipe(
    Stream.scan(
      () => Buffer.alloc(0),
      (head, chunk) => Buffer.concat([head, chunk]),
    ),
    Stream.takeUntil((head) => head.length >= count),
    Stream.runLast,
    Effect.map((head) =>
      Option.getOrElse(head, () => Buffer.alloc(0)).subarray(0, count),
    ),
  );

/** Where a tar header block names its format, and the name every tar since
 *  POSIX.1-1988 writes there (GNU tar's variant starts with it too). */
const TAR_MAGIC = { offset: 257, text: 'ustar' };

/**
 * Extract the tar archive `tar` into `destDir`, a directory made for
 * it. The archive is untrusted: only its files and directories are written,
 * each beneath `destDir`; a path named twice keeps its last entry. A link, or a path that
 * leaves the directory, is skipped and named in the log; with no link ever
 * made, a path inside the directory stays inside it. Interruption (the
 * deadline's included) stops the writes.
 */
const extractTarFile = Effect.fn('arxivProcessor.extractTarFile')(function* (
  tar: Stream.Stream<Uint8Array, ArxivSourcePermanentError>,
  destDir: string,
): Effect.fn.Return<
  void,
  ArxivSourcePermanentError,
  FileSystem.FileSystem | Path.Path
> {
  yield* Effect.logDebug(`Extracting tar archive to ${destDir}`);
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const extract = tar.pipe(
    Stream.pipeThroughChannel(Tar.decode()),
    Stream.runForEach(({ header, body }) => {
      const target = paths.resolveWithin(destDir, header.path);
      if (
        Option.isNone(target) ||
        (header.type !== 'File' && header.type !== 'Directory')
      )
        return Effect.logWarning(
          `Skipped archive entry (${header.type}): ${header.path}`,
        );
      if (header.type === 'Directory')
        return fs.makeDirectory(target.value, { recursive: true });
      return Effect.andThen(
        fs.makeDirectory(paths.dirname(target.value), { recursive: true }),
        Stream.run(body, fs.sink(target.value)),
      );
    }),
  );
  yield* extract.pipe(
    Effect.timeout(Duration.millis(EXTRACT_TIMEOUT_MS)),
    Effect.catch((cause) => {
      const error = Cause.isTimeoutError(cause)
        ? 'Extraction timed out'
        : cause.message;
      return Effect.logError(`Failed to extract tar file: ${error}`).pipe(
        Effect.andThen(
          Effect.fail(
            new ArxivSourcePermanentError({
              message: `Failed to extract arXiv source: ${error}`,
            }),
          ),
        ),
      );
    }),
  );
}, withLogChannel(ARXIV_CHANNEL));

/** Download the source of the paper `input` names into the project and
 *  succeed with the directory it is in. */
export const downloadArxivSource = Effect.fn('arxivProcessor.downloadSource')(
  function* (input: string, options: DownloadSourceOptions) {
    const { roots, destination, indent } = options;
    const workspaceRoot = roots.workspace;
    const progress = yield* LatexProgress;
    // Normalize input (URL or ID) to plain arXiv ID
    const id = normaliseArxivIdentifier(input);
    if (!id) {
      return yield* new ArxivSourcePermanentError({
        message: INVALID_ARXIV_INPUT_ERROR,
      });
    }

    yield* Effect.logInfo(`Downloading arXiv source for ID: ${id}`);

    if (!workspaceRoot) {
      return yield* new ArxivSourcePermanentError({
        message: 'No workspace folder is open',
      });
    }

    const isRoot = destination === 'root';
    const paperDirFull = path.join(
      workspaceRoot,
      isRoot ? '.' : arxivReferencesDir(id),
    );

    if (!(yield* hasExistingSource(isRoot, paperDirFull))) {
      yield* claimDirAndPlaceSource(id, paperDirFull, isRoot);
    }

    if (indent && indentsDestination(destination)) {
      progress('Formatting LaTeX files...', 85);

      const indentResult = yield* permanentFs(
        indentLatexFilesInDirectory(
          workspaceRoot,
          yield* resolveLatexFormatter(roots),
          paperDirFull,
        ),
      );

      // Formatting is post-processing on a source that has landed, so its
      // failure does not fail the download; it is said, never a bare count.
      const indented = describeIndent(indentResult);
      if (indentResult.status !== 'formatted' || indentResult.failed.length)
        yield* Effect.logWarning(indented);
      progress(indented, 95);
    }

    progress('arXiv source downloaded successfully!', 100);

    yield* Effect.logInfo(`arXiv source downloaded to: ${paperDirFull}`);

    return paperDirFull;
  },
  withLogChannel(ARXIV_CHANNEL),
);

/**
 * Whether a previously-downloaded source already exists at the paper directory.
 * Skipped for the workspace root, where stray .tex files would be a false
 * positive.
 */
const hasExistingSource: (
  isRoot: boolean,
  paperDirFull: string,
) => Effect.Effect<
  boolean,
  ArxivSourceError,
  FileSystem.FileSystem | Path.Path
> = Effect.fn('hasExistingSource')(function* (
  isRoot: boolean,
  paperDirFull: string,
) {
  if (isRoot) {
    return false;
  }
  const fs = yield* FileSystem.FileSystem;
  if ((yield* permanentFs(entryTypeIn(fs, paperDirFull))) === undefined) {
    return false;
  }
  // One unreadable entry must not turn "the source is already here" into a
  // failed download; the tolerant listing drops that entry instead.
  const entries = yield* permanentFs(readDirectoryTypedTolerant(paperDirFull));
  const hasTexFiles = entries.some(([name]) => isLatexFile(name));
  if (hasTexFiles) {
    yield* Effect.logInfo(`arXiv source already exists at: ${paperDirFull}`);
  }
  return hasTexFiles;
}, withLogChannel(ARXIV_CHANNEL));

/**
 * Remove the paper directory an unfinished download created: a partial
 * tree holding one `.tex` would pass `hasExistingSource` on the next
 * download, which would then report an incomplete source as downloaded.
 * A removal that fails is a warning, and its message is what the
 * download's own failure carries, so the user knows to remove the tree.
 * @returns null once removed, else the message naming what is left.
 */
function removeUnfinishedPaperDir(
  paperDirFull: string,
): Effect.Effect<string | null, never, FileSystem.FileSystem> {
  return Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.remove(paperDirFull, { recursive: true, force: true });
  }).pipe(
    Effect.as(null),
    Effect.catch((error) => {
      const message = `A partial source was left at ${paperDirFull} (${toErrorMessage(error)}); remove it before downloading again.`;
      return Effect.logWarning(message).pipe(Effect.as(message));
    }),
    withLogChannel(ARXIV_CHANNEL),
  );
}

/**
 * Download the arXiv source and place it into the paper directory
 * (`downloadAndPlaceSource`). A paper directory this download creates is its
 * own until the source is fully placed: any other exit -- a PDF-only
 * submission, a failed extraction, or Cancel mid-extraction -- removes it
 * (`removeUnfinishedPaperDir`), and a failure whose directory could not be
 * removed says so. A directory that was already there, and the workspace
 * root, belong to the user and stay.
 */
const claimDirAndPlaceSource = Effect.fn(
  'arxivProcessor.claimDirAndPlaceSource',
)(function* (id: string, paperDirFull: string, isRoot: boolean) {
  const fs = yield* FileSystem.FileSystem;
  // The claim is the create itself: a non-recursive `makeDirectory` either
  // makes the directory, and this download owns it, or fails
  // `AlreadyExists`, and it is the user's or a concurrent download's. An
  // existence probe before the create let two downloads of one id (two
  // runs, or a run and the host command) both pass it, both believe they
  // owned the directory, and the loser's cleanup remove the winner's
  // placed source.
  const ownsPaperDir = isRoot
    ? false
    : yield* permanentFs(
        fs.makeDirectory(path.dirname(paperDirFull), { recursive: true }).pipe(
          Effect.andThen(fs.makeDirectory(paperDirFull)),
          Effect.as(true),
          Effect.catchReason('PlatformError', 'AlreadyExists', () =>
            Effect.succeed(false),
          ),
        ),
      );
  // `Effect.scoped` closes the staging directory's finalizer here, on
  // success, failure and interruption alike, before the paper directory
  // that holds it is removed.
  const placed = Effect.scoped(downloadAndPlaceSource(id, paperDirFull));
  if (!ownsPaperDir) return yield* placed;
  const removeUnfinished = removeUnfinishedPaperDir(paperDirFull);
  return yield* placed.pipe(
    // Cancel or a defect reads no failure message: the warning is all.
    Effect.onExit((exit) =>
      Exit.isFailure(exit) &&
      (Cause.hasInterrupts(exit.cause) || !Cause.hasFails(exit.cause))
        ? Effect.asVoid(removeUnfinished)
        : Effect.void,
    ),
    // A failure carries what its cleanup left behind; with a partial
    // tree in place, trying again cannot help, so it is permanent.
    Effect.catch((error) =>
      Effect.flatMap(removeUnfinished, (left) =>
        Effect.fail(
          left === null
            ? error
            : new ArxivSourcePermanentError({
                message: `${error.message} ${left}`,
              }),
        ),
      ),
    ),
  );
});

/**
 * Download the arXiv source into a unique staging directory in the paper
 * directory and place the source files into the paper root. The staging directory is removed by a scope
 * finalizer, so the caller must run this inside `Effect.scoped`.
 */
const downloadAndPlaceSource = Effect.fn(
  'arxivProcessor.downloadAndPlaceSource',
)(function* (id: string, paperDirFull: string) {
  const fs = yield* FileSystem.FileSystem;
  const progress = yield* LatexProgress;
  // A staging directory of this download's own: a fixed name derived from
  // the id would be shared by two downloads of the same paper, which
  // would then stream into one archive file and remove each other's
  // staging. The prefix keeps it clear of a user's `download/` folder.
  const downloadDirFull = yield* Effect.acquireRelease(
    permanentFs(
      fs.makeTempDirectory({
        directory: paperDirFull,
        prefix: `.arxiv-download-${paperDirName(id)}-`,
      }),
    ),
    (directory) =>
      removeBestEffort(fs, [directory], 'staging download dir', {
        recursive: true,
      }).pipe(withLogChannel(ARXIV_CHANNEL)),
  );
  const downloadedPath = path.join(downloadDirFull, 'source');

  progress(`Downloading arXiv source for ${id}...`, 20);

  const downloadUrl = `https://arxiv.org/src/${id}`;
  yield* downloadFile(downloadUrl, downloadedPath);
  yield* placeSourceFiles(downloadedPath, downloadDirFull, paperDirFull);
});

/**
 * Place the downloaded source into the paper directory: extract a tar
 * archive in staging and move its entries in, or name a single source file
 * main.tex; nothing existing is overwritten. What the download is (a PDF,
 * gzipped or not, an archive or one file) is read from its bytes: the file
 * name and content type a server sends are claims about them.
 */
const placeSourceFiles = Effect.fn('arxivProcessor.placeSourceFiles')(
  function* (
    downloadedPath: string,
    downloadDirFull: string,
    paperDirFull: string,
  ) {
    const fs = yield* FileSystem.FileSystem;
    const progress = yield* LatexProgress;
    const downloaded = fs
      .stream(downloadedPath)
      .pipe(Stream.mapError(permanentFsError));
    const start = yield* firstBytes(downloaded, 4);
    if (start.toString('latin1') === '%PDF') {
      return yield* new ArxivSourcePermanentError({
        message: PDF_ONLY_SUBMISSION_ERROR,
      });
    }
    const gzipped = start[0] === 0x1f && start[1] === 0x8b;
    const source = gzipped ? downloaded.pipe(gunzip) : downloaded;
    const end = TAR_MAGIC.offset + TAR_MAGIC.text.length;
    const isArchive =
      (yield* firstBytes(source, end))
        .subarray(TAR_MAGIC.offset, end)
        .toString('latin1') === TAR_MAGIC.text;

    if (isArchive) {
      progress('Extracting source files...', 60);
      // Staged fresh (a killed run's leftover never collides): no entry
      // overwrites the workspace; Cancel cannot split the moves.
      const extractedDir = yield* permanentFs(
        fs.makeTempDirectory({ directory: downloadDirFull, prefix: 'x-' }),
      );
      const staged = (entry: string) => path.join(extractedDir, entry);
      const placed = (entry: string) => path.join(paperDirFull, entry);
      yield* extractTarFile(source, extractedDir);
      const entries = yield* permanentFs(fs.readDirectory(extractedDir));
      const collisions = yield* Effect.filter(
        entries,
        (entry) =>
          permanentFs(
            Effect.map(
              entryTypeIn(fs, placed(entry)),
              (type) => type !== undefined,
            ),
          ),
        { concurrency: 16 },
      );
      if (collisions.length > 0) {
        const message = `Target already exists: ${collisions.map(placed).join(', ')}`;
        return yield* new ArxivSourcePermanentError({ message });
      }
      progress('Placing source files...', 80);
      yield* permanentFs(
        Effect.forEach(entries, (e) => fs.rename(staged(e), placed(e)), {
          discard: true,
        }),
      ).pipe(Effect.uninterruptible);
      return;
    }

    // A gzipped single file is decompressed in staging first, chunk by
    // chunk; interruption closes gunzip and both handles.
    let sourceFilePath = downloadedPath;
    if (gzipped) {
      progress('Decompressing source file...', 60);
      sourceFilePath = path.join(downloadDirFull, 'main.tex');
      yield* source.pipe(
        Stream.run(fs.sink(sourceFilePath)),
        Effect.catchTag('PlatformError', (error) =>
          Effect.fail(permanentFsError(error)),
        ),
      );
    }

    // Rename to main.tex and move to paper root. The facade's `rename`
    // refused to clobber an existing target (its platform provider threw
    // `EEXIST`), while the standard library's `rename` is node's, which
    // overwrites silently — so the existence check is spelled out here. A dangling
    // `main.tex` symlink names an entry too, and must block the rename
    // rather than be replaced by a regular file.
    const targetPath = path.join(paperDirFull, 'main.tex');
    if ((yield* permanentFs(entryTypeIn(fs, targetPath))) !== undefined) {
      return yield* new ArxivSourcePermanentError({
        message: `Target already exists: ${targetPath}`,
      });
    }
    yield* permanentFs(fs.rename(sourceFilePath, targetPath));
  },
);
