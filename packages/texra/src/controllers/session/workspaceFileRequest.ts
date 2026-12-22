/**
 * The `workspaceFile` host request: the editor pane's directory listing,
 * file read and write-if-unchanged on the session's workspace, and the
 * picture a message names by its path. A path from a surface is untrusted
 * input: `../` traversal or a symlink would otherwise reach anything the user
 * can, so the editor's paths are confined to the workspace before touching
 * disk. A picture is the exception (`readImage`).
 *
 * The workspace's rooted view (`WorkspaceFs`) refuses a path that leaves the
 * root lexically; the real paths of the root and the target then keep a
 * symlink inside the project from leading outside it. The I/O goes to the
 * process `FileSystem` on those canonical paths, which a symlinked root
 * places outside the lexical root the view would accept.
 */

// Node imports
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  sep,
} from 'node:path';

// Third-party imports
import { Effect, FileSystem, type Path, type PlatformError } from 'effect';
import * as Base64 from 'effect/encoding/Base64';

// Local imports - harness
import {
  normalizeFilePath,
  Rejected,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';
import { isOfficeDocument } from '@texra-ai/worldline/host';
import {
  entryTypeIn,
  meansAbsent,
  readDirectoryTypedTolerant,
  readNormalizedFile,
  isPathWithin,
} from '@texra-ai/worldline/node';
import { WorkspaceFs } from '@texra-ai/worldline/plugins';

// Local imports - app
import { FILE_HANDLING_RULES } from '@texra/common/files/fileHandlingRules';
import type { WriteProjectFile } from '@texra/controllers/session/projectFileWrite';
import { getIncludedExtensions } from '@texra/common/files/fileTypeUtils';
import {
  type FileFilterConfig,
  passesFileFilters,
  shouldVisitDirectory,
} from '@texra/common/files/fileListingRules';
import type { HostCommand } from '@texra/shared/session/hostRequest';
import type { HostOutcome } from '@texra/shared/session/sessionFrames';

type WorkspaceFileAction = Extract<
  HostCommand,
  { kind: 'workspaceFile' }
>['action'];

/** Every containment failure reads the same: which rule refused the path
 *  tells the user nothing they can act on. */
const outsideWorkspace = () =>
  new Rejected({
    reason: 'Only files inside the project folder can be opened.',
  });

/** The rooted view's rejection (no folder open, or a path that leaves the
 *  root) is the boundary; any other failure is the filesystem's own. */
const atBoundary = <A, R>(
  self: Effect.Effect<A, PlatformError.PlatformError, R>,
) =>
  self.pipe(
    Effect.catchReason('PlatformError', 'BadArgument', () =>
      Effect.fail(outsideWorkspace()),
    ),
  );

/** `canonicalTarget` when it lies inside `canonicalRoot`; both are real
 *  paths, so neither `..` nor a symlink can carry it out. */
const within = (canonicalRoot: string, canonicalTarget: string) =>
  isPathWithin(canonicalRoot, canonicalTarget)
    ? Effect.succeed(canonicalTarget)
    : Effect.fail(outsideWorkspace());

/** The real path of an existing workspace entry, or the boundary rejection. */
const resolveExisting = Effect.fn('workspaceFileRequest.resolveExisting')(
  function* (inputPath: string) {
    const workspace = yield* WorkspaceFs;
    const [canonicalRoot, canonicalTarget] = yield* Effect.all(
      [workspace.realPath('.'), workspace.realPath(inputPath)],
      { concurrency: 2 },
    ).pipe(atBoundary);
    return yield* within(canonicalRoot, canonicalTarget);
  },
);

/**
 * Where a save of `inputPath` lands, without requiring the file itself to
 * still exist. The canonical parent remains mandatory, so recreating an
 * externally deleted file cannot bypass the workspace or symlink boundary.
 */
const resolveWritable = Effect.fn('workspaceFileRequest.resolveWritable')(
  function* (inputPath: string) {
    const existing = yield* resolveExisting(inputPath).pipe(
      // Absent, and nothing else: a permission or I/O failure on the same
      // call is a real fault and must not read as "not there yet".
      Effect.catchIf(meansAbsent, () => Effect.undefined),
    );
    if (existing !== undefined) return existing;

    const workspace = yield* WorkspaceFs;
    const absolutePath = yield* workspace.resolve(inputPath).pipe(atBoundary);
    // A dangling symlink also makes realPath fail with ENOENT. It must stay
    // rejected: writing through it could create a target outside the
    // workspace. The link-aware probe reports a link as itself (`stat`
    // follows it), and any failure other than "not there" rejects the write.
    if ((yield* entryTypeIn(workspace, absolutePath)) === 'SymbolicLink') {
      return yield* new Rejected({
        reason: 'Symbolic links cannot be recreated by the editor.',
      });
    }
    const [canonicalRoot, canonicalParent] = yield* Effect.all(
      [workspace.realPath('.'), workspace.realPath(dirname(absolutePath))],
      { concurrency: 2 },
    ).pipe(
      Effect.catchIf(meansAbsent, () =>
        Effect.fail(
          new Rejected({
            reason:
              'The file cannot be recreated because its parent folder no longer exists.',
          }),
        ),
      ),
    );
    return yield* within(
      canonicalRoot,
      join(canonicalParent, basename(absolutePath)),
    );
  },
);

/**
 * One directory of the project tree. The tree is a code editor, not the
 * agent input picker: it shares the picker's ignored directories but not
 * its keyword and file-name exclusions, and hides only known binary media
 * and office formats. A symlink is not listed: its target is either a second
 * entry for a file already in the tree or outside the project. The entries
 * come as the file system returns them: the tree that shows them sorts them.
 */
const listDirectory = Effect.fn('workspaceFileRequest.listDirectory')(
  function* (requested: string) {
    const root = (yield* WorkspaceFs).root;
    if (root === undefined) return [];
    const directory = normalizeFilePath(requested)
      .replace(/^\.\//, '')
      .replace(/\/$/, '');
    const filters: FileFilterConfig = {
      include: [],
      excludeExtensions: [...getIncludedExtensions('media'), '.vsix'],
      excludeDirs: FILE_HANDLING_RULES.ignored.directories,
      excludeKeywords: [],
      excludeFiles: [],
    };
    const absoluteDirectory = directory
      ? yield* resolveExisting(directory)
      : root;
    // The typed listing reports a link as itself, where `stat` would follow
    // it. The tolerant form drops an entry whose type cannot be read
    // (warn-logged) rather than failing the tree.
    const entries = yield* readDirectoryTypedTolerant(absoluteDirectory);
    return entries.flatMap(([name, type]) => {
      if (type === 'SymbolicLink') return [];
      const path = normalizeFilePath(directory ? join(directory, name) : name);
      if (type === 'Directory') {
        return shouldVisitDirectory(path, filters)
          ? [{ path, isDirectory: true }]
          : [];
      }
      return type === 'File' &&
        !isOfficeDocument(path) &&
        passesFileFilters(path, filters)
        ? [{ path, isDirectory: false }]
        : [];
    });
  },
);

/**
 * A save lands only while the file still holds what the editor last read
 * (`base`); a run that rewrote it meanwhile is answered `changedOnDisk`, and
 * the editor asks whether to overwrite or reload. The path is confined
 * here, and `write`, the session's own writer, decides where the check and
 * the write run. A file gone since the read is recreated, as a deleted file
 * always was. Saves of one file arrive one at a time: the editor waits for
 * each answer.
 */
const writeFile = Effect.fn('workspaceFileRequest.writeFile')(function* (
  target: string,
  contents: string,
  base: string | null,
  write: WriteProjectFile,
) {
  const absolutePath = yield* resolveWritable(target);
  const written = yield* write(
    absolutePath,
    contents,
    base === null ? { kind: 'anything' } : { kind: 'holds', contents: base },
  );
  return { kind: written ? 'done' : 'changedOnDisk' } satisfies HostOutcome;
});

const readFile = Effect.fn('workspaceFileRequest.readFile')(function* (
  target: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const absolutePath = yield* resolveExisting(target);
  // LF-only with a UTF-8 BOM kept, so the editor's verbatim save keeps it.
  const contents = yield* readNormalizedFile(fs, absolutePath);
  return { kind: 'contents', contents } satisfies HostOutcome;
});

/** The picture formats a browser draws, by file extension. */
const IMAGE_TYPES: Readonly<Record<string, string>> = Object.freeze({
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
});

/**
 * A picture a message names, as an address an `<img>` draws: the surface
 * cannot read the file, and its content policy loads no other. A relative
 * path is the project's; an absolute one may lie anywhere, since a script
 * often leaves a plot in a temporary folder. The bytes go only to the
 * person's own window, and the type is read off the real path, so a link
 * named like a picture cannot show another kind of file.
 */
const readImage = Effect.fn('workspaceFileRequest.readImage')(function* (
  target: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const named = isAbsolute(target)
    ? target
    : yield* (yield* WorkspaceFs).resolve(target).pipe(atBoundary);
  const absolutePath = yield* fs
    .realPath(named)
    .pipe(
      Effect.catchIf(meansAbsent, () =>
        Effect.fail(new Rejected({ reason: `${target} does not exist.` })),
      ),
    );
  const mimeType = IMAGE_TYPES[extname(absolutePath).toLowerCase()];
  if (mimeType === undefined)
    return yield* new Rejected({
      reason: `${basename(absolutePath)} is not a picture that can be shown here.`,
    });
  const bytes = yield* fs.readFile(absolutePath);
  return {
    kind: 'image',
    url: `data:${mimeType};base64,${Base64.encode(bytes)}`,
  } satisfies HostOutcome;
});

/**
 * A file of the project as a live view's page reads it: any kind, and none
 * outside the project, since the page is code the model wrote. Nor one whose
 * name or folder starts with a dot, where a project keeps its keys (`.env`,
 * `.git/config`). The type
 * matters for the two a browser is strict about, a script and a picture.
 */
const readData = Effect.fn('workspaceFileRequest.readData')(function* (
  target: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const absolutePath = yield* resolveExisting(target).pipe(
    Effect.catchIf(meansAbsent, () =>
      Effect.fail(new Rejected({ reason: 'No such file in the project.' })),
    ),
  );
  const root = yield* (yield* WorkspaceFs).realPath('.').pipe(atBoundary);
  if (
    relative(root, absolutePath)
      .split(sep)
      .some((name) => name.startsWith('.'))
  )
    return yield* new Rejected({
      reason:
        'A page cannot read a file or folder whose name starts with a dot.',
    });
  const extension = extname(absolutePath).toLowerCase();
  const mimeType =
    IMAGE_TYPES[extension] ??
    (extension === '.js' || extension === '.mjs'
      ? 'text/javascript'
      : 'application/octet-stream');
  const bytes = yield* fs.readFile(absolutePath);
  return {
    kind: 'data',
    url: `data:${mimeType};base64,${Base64.encode(bytes)}`,
  } satisfies HostOutcome;
});

/**
 * Answer one `workspaceFile` action on the session's workspace. Every
 * failure is the request's `Rejected` answer, which the editor shows: a
 * filesystem failure in its own words. `write` is the session's writer of
 * project files (`GuiSession.writeFile`).
 */
export const answerWorkspaceFile = Effect.fn('answerWorkspaceFile')(
  function* (
    action: WorkspaceFileAction,
    write: WriteProjectFile,
  ): Effect.fn.Return<
    HostOutcome,
    Rejected | PlatformError.PlatformError,
    WorkspaceFs | FileSystem.FileSystem | Path.Path
  > {
    switch (action.kind) {
      case 'list':
        return {
          kind: 'entries',
          entries: yield* listDirectory(action.directory),
        };
      case 'read':
        return yield* readFile(action.path);
      case 'readImage':
        return yield* readImage(action.path);
      case 'readData':
        return yield* readData(action.path);
      case 'write':
        return yield* writeFile(
          action.path,
          action.contents,
          action.base,
          write,
        );
    }
  },
  Effect.catchTag('PlatformError', (error) =>
    Effect.fail(new Rejected({ reason: toErrorMessage(error) })),
  ),
);
