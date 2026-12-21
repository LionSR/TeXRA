/**
 * LaTeX preview and diff operations for tool edit approval.
 * Handles creating temp files, running latexdiff, and building PDFs.
 *
 * The approval controller runs the preview in the scope of the request.
 */

import path from 'node:path';

import {
  Cause,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  type Path,
  Schema,
  Scope,
  type Semaphore,
} from 'effect';

import type {
  ApprovalFileContents,
  ApprovalTempFiles,
} from '@texra/controllers/approval/tempFileManager';
import { sessionFsLayer } from '@texra-ai/worldline/host';
import {
  logFailure,
  pathToLocationIn,
  withLogChannel,
} from '@texra-ai/worldline/plugins';
import { meansAbsent, removeBestEffort } from '@texra-ai/worldline/node';
import { toErrorMessage, type FileLocation } from '@texra-ai/worldline/schemas';
import { auxFilesOf } from '@texra/housekeeping/artifactFiles';
import { WORKSPACE_DIFF_SUFFIX } from '@texra/common/files/fileHandlingRules';
import { latexdiff } from '@texra/latex/latexdiff';
import { compileLatex2Pdf } from '@texra/latex/texTools';
import type { WorkspaceRoots } from '@texra-ai/worldline';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

const CHANNEL = 'latexPreview';

/**
 * The host's build-and-show display, as the program it is: `previewLatex`
 * below yields it, and the approval controller forks it so a build
 * outlives the preview whose completion race interrupts it. It answers the
 * folder the build writes into, whose files the preview's cleanup removes.
 */
export type BuildDisplayFn = (
  location: FileLocation,
) => Effect.Effect<string, Error, PreviewServices>;

/**
 * A TeX file a host could not compile to show it. The message is the whole
 * sentence the user reads.
 */
class DisplayCompileFailed extends Schema.TaggedError<DisplayCompileFailed>()(
  'DisplayCompileFailed',
  { message: Schema.String },
) {}

/** A preview asked for with no workspace folder to stage its files in. */
class PreviewWorkspaceMissing extends Schema.TaggedError<PreviewWorkspaceMissing>()(
  'PreviewWorkspaceMissing',
  { message: Schema.String },
) {}

/**
 * Compile a TeX file to show it, into `outputDirectory` (where the host's
 * viewer reads the PDF), answering the PDF's path. A missing compiler or a
 * failed build fails with the sentence the host shows. A failed build's log
 * tail goes to the app log, not the sentence: a toast or a native dialog
 * cannot scroll a log of a few hundred lines, and in the message rather than
 * a `data` annotation because the sink bounds an annotation to 2000
 * characters.
 */
export const compileForDisplay = Effect.fn('latexPreview.compileForDisplay')(
  function* (
    roots: WorkspaceRoots,
    location: FileLocation,
    outputDirectory: string,
  ): Effect.fn.Return<string, DisplayCompileFailed, PreviewServices> {
    const sourcePath = location.absolutePath;
    const built = yield* Effect.provide(
      compileLatex2Pdf(location, roots, { outputDirectory }),
      sessionFsLayer(roots),
    ).pipe(
      // No compiler to drive: the message names it and how to install one.
      Effect.catchTag('ToolMissing', (missing) =>
        Effect.fail(
          new DisplayCompileFailed({
            message: `Cannot preview ${sourcePath}: ${missing.message}`,
          }),
        ),
      ),
    );
    if (built.ok) return built.pdfPath;
    // Channel this log only, not the aspect: `compileLatex2Pdf` above logs
    // without a channel so it takes the caller's, and an aspect here would
    // re-channel its lines to `latexPreview`.
    yield* Effect.logError(
      `LaTeX build failed for ${sourcePath}:\n${built.logTail}`,
    ).pipe(withLogChannel(CHANNEL));
    return yield* new DisplayCompileFailed({
      message: `LaTeX build failed for ${sourcePath}. See the LaTeX log in ${outputDirectory} for details.`,
    });
  },
);

/** Interface for entries that support LaTeX preview operations */
export interface LatexPreviewEntry {
  /**
   * The session's roots: the temp files are placed under that workspace and
   * the diff reads its settings from those slots. These programs run outside
   * the tool call, so the entry carries the roots rather than reading an
   * ambient workspace scope.
   */
  readonly roots: WorkspaceRoots;
  /** Use the window's copies if it opened an editor, otherwise use
   *  the original proposal. */
  readonly preview: {
    readonly staged: Effect.Effect<
      Pick<ApprovalTempFiles, 'originalPath' | 'proposedPath'> | undefined
    >;
    readonly request: ApprovalFileContents;
  };
  /** Each preview removes its files together after its builds have stopped. */
  readonly files: Scope.Scope;
  /** One LaTeX operation at a time: one started while another runs does
   *  nothing. */
  readonly operation: Semaphore.Semaphore;
  /** Report a failed operation to the person. */
  onError: (message: string) => Effect.Effect<void>;
}

/** Length of the random suffix for temp file names (8 hex digits of a UUID, 2^32 combinations) */
const TEMP_ID_LENGTH = 8;

/**
 * What `previewLatex` and the host build it calls take from the
 * runtime a host runs them on: the temp files this module stages, and the
 * workspace-rooted compile a build display runs behind them. A host provides
 * them once, where it forks the approval controller's `follow`.
 */
export type PreviewServices =
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner;

/** Both previews keep the staged files until their builds have stopped. */
export const previewLatex = Effect.fn('latexPreview.previewLatex')(
  function* (
    entry: LatexPreviewEntry,
    action: 'previewProposed' | 'showLatexdiff',
    // Starts the host's build in a fiber that outlives this preview, whose
    // completion race interrupts the wait below but not the build.
    startBuild: (
      location: FileLocation,
    ) => Effect.Effect<Fiber.Fiber<string, Error>, never, PreviewServices>,
  ) {
    const workspaceRoot = entry.roots.workspace;
    if (!workspaceRoot) {
      return yield* new PreviewWorkspaceMissing({
        message: 'No project folder open',
      });
    }
    const fs = yield* FileSystem.FileSystem;
    const { request } = entry.preview;
    const staged = yield* entry.preview.staged;
    // Keep the copies beside the source so relative inputs resolve there.
    const { dir, name, ext } = path.parse(
      path.isAbsolute(request.path)
        ? request.path
        : path.join(workspaceRoot, request.path),
    );
    const paths: string[] = [];
    const stage = Effect.fn('latexPreview.stage')(function* (
      side: 'original' | 'proposed' | 'preview',
    ) {
      const [filePath, fallback] =
        side === 'original'
          ? [staged?.originalPath, request.originalContent]
          : [staged?.proposedPath, request.proposedContent];
      // Preserve the saved line endings and BOM. A missing copy is expected
      // during cleanup. Other failures may hide saved edits, so warn.
      const content =
        filePath === undefined
          ? fallback
          : yield* fs.readFile(filePath).pipe(
              Effect.map((bytes) =>
                Buffer.from(
                  bytes.buffer,
                  bytes.byteOffset,
                  bytes.byteLength,
                ).toString('utf8'),
              ),
              Effect.catch((error) =>
                meansAbsent(error)
                  ? Effect.succeed(fallback)
                  : Effect.logWarning(
                      `Failed to read ${filePath}; previewing held content (saved hand edits may be missing): ${toErrorMessage(error)}`,
                    ).pipe(
                      Effect.annotateLogs({ data: error }),
                      Effect.as(fallback),
                    ),
              ),
            );
      const id = crypto.randomUUID().slice(0, TEMP_ID_LENGTH);
      const absolutePath = path.join(dir, `${name}_${side}-${id}${ext}`);
      paths.push(absolutePath);
      yield* fs.writeFileString(absolutePath, content);
      return { absolutePath, content };
    }, withLogChannel(CHANNEL));

    const prepare = Effect.gen(function* () {
      if (action === 'previewProposed') {
        return (yield* stage('preview')).absolutePath;
      }
      const [base, edited] = yield* Effect.all(
        [stage('original'), stage('proposed')],
        { concurrency: 2 },
      );
      const stem = path.parse(edited.absolutePath).name;
      const output = path.join(dir, `${stem}${WORKSPACE_DIFF_SUFFIX}.tex`);
      paths.push(output);
      yield* latexdiff(base, edited, entry.roots, output).pipe(
        withLogChannel('ToolEditApproval'),
      );
      return output;
    });

    // A failed or interrupted write can still leave partial files behind.
    // Wait until all writes end, then register one cleanup for this preview.
    let build: Fiber.Fiber<string, Error> | undefined;
    const cleanup = Effect.gen(function* () {
      // The files scope closes after the build stops, so this await is
      // immediate; a failed build names no folder.
      const built = build && (yield* Fiber.await(build));
      const buildFolder =
        built && Exit.isSuccess(built) ? built.value : undefined;
      const aux = yield* auxFilesOf(paths, buildFolder).pipe(
        Effect.catch((error) =>
          logFailure(
            CHANNEL,
            `Failed to list the build files in ${dir}`,
          )(error).pipe(Effect.as([])),
        ),
      );
      yield* removeBestEffort(fs, [...paths, ...aux], 'temp file');
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fs),
      withLogChannel(CHANNEL),
    );
    const display = yield* prepare.pipe(
      Effect.onExit(() => Scope.addFinalizer(entry.files, cleanup)),
    );
    build = yield* startBuild(pathToLocationIn(workspaceRoot, display));
    yield* Fiber.join(build);
  },
  (operation, entry, action) =>
    operation.pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : entry.onError(
              `${action === 'previewProposed' ? 'Preview' : 'latexdiff'} failed: ${toErrorMessage(cause)}`,
            ),
      ),
      entry.operation.withPermitsIfAvailable(1),
      Effect.asVoid,
    ),
);
