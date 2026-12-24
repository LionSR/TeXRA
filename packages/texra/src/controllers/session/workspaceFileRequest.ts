/**
 * The `workspaceFile` host request: the editor pane's directory listing,
 * file read and write-if-unchanged on the session's workspace, and the
 * picture a message names by its path. A path from a surface is untrusted
 * input: `../` traversal or a symlink would otherwise reach anything the user
 * can, so the editor's paths are confined to the workspace before touching
 * disk. A picture is the exception (`readImage`).
 *
 * A path that leaves the root as it is spelled is refused before it is looked
 * up, so the answer never says whether such a file exists. The real paths of
 * the root and the target then keep a symlink inside the project from leading
 * outside it, and the I/O goes to those real paths.
 */

// Node imports
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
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
  readDirectoryTyped,
  readNormalizedFile,
  isPathWithin,
} from '@texra-ai/worldline/node';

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

/** The project folder and `inputPath` under it as spelled, or the boundary
 *  rejection: no folder is open, or the path leaves it. */
const inProject = (root: string | undefined, inputPath: string) => {
  const named = root === undefined ? undefined : resolve(root, inputPath);
  return root !== undefined && named !== undefined && isPathWithin(root, named)
    ? Effect.succeed({ root, named })
    : Effect.fail(outsideWorkspace());
};

/** `target` when it lies inside `root`; both are real paths, so neither `..`
 *  nor a symlink can carry it out. */
const within = (root: string, target: string) =>
  isPathWithin(root, target)
    ? Effect.succeed({ root, target })
    : Effect.fail(outsideWorkspace());

/** The real paths of the project folder and of an existing entry in it, or
 *  the boundary rejection. */
const resolveExisting = Effect.fn('workspaceFileRequest.resolveExisting')(
  function* (project: string | undefined, inputPath: string) {
    const { root, named } = yield* inProject(project, inputPath);
    const fs = yield* FileSystem.FileSystem;
    return yield* within(yield* fs.realPath(root), yield* fs.realPath(named));
  },
);

/**
 * Where a save of `inputPath` lands, without requiring the file itself to
 * still exist. The canonical parent remains mandatory, so recreating an
 * externally deleted file cannot bypass the workspace or symlink boundary.
 */
const resolveWritable = Effect.fn('workspaceFileRequest.resolveWritable')(
  function* (project: string | undefined, inputPath: string) {
    const existing = yield* resolveExisting(project, inputPath).pipe(
      // Absent, and nothing else: a permission or I/O failure on the same
      // call is a real fault and must not read as "not there yet".
      Effect.catchIf(meansAbsent, () => Effect.undefined),
    );
    if (existing !== undefined) return existing.target;

    const { root, named } = yield* inProject(project, inputPath);
    const fs = yield* FileSystem.FileSystem;
    // A dangling symlink also makes realPath fail with ENOENT. It must stay
    // rejected: writing through it could create a target outside the
    // workspace. The link-aware probe reports a link as itself (`stat`
    // follows it), and any failure other than "not there" rejects the write.
    if ((yield* entryTypeIn(fs, named)) === 'SymbolicLink') {
      return yield* new Rejected({
        reason: 'Symbolic links cannot be recreated by the editor.',
      });
    }
    const [canonicalRoot, canonicalParent] = yield* Effect.all(
      [fs.realPath(root), fs.realPath(dirname(named))],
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
    return (yield* within(
      canonicalRoot,
      join(canonicalParent, basename(named)),
    )).target;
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
  function* (project: string | undefined, requested: string) {
    if (project === undefined) return [];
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
      ? (yield* resolveExisting(project, directory)).target
      : project;
    // The typed listing reports a link as itself, where `stat` would follow
    // it. The tolerant form drops an entry whose type cannot be read
    // (warn-logged) rather than failing the tree.
    const entries = yield* readDirectoryTyped(absoluteDirectory);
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
  project: string | undefined,
  target: string,
  contents: string,
  base: string | null,
  write: WriteProjectFile,
) {
  const absolutePath = yield* resolveWritable(project, target);
  const written = yield* write(
    absolutePath,
    contents,
    base === null ? { kind: 'anything' } : { kind: 'holds', contents: base },
  );
  return { kind: written ? 'done' : 'changedOnDisk' } satisfies HostOutcome;
});

const readFile = Effect.fn('workspaceFileRequest.readFile')(function* (
  project: string | undefined,
  inputPath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const { target } = yield* resolveExisting(project, inputPath);
  // LF-only with a UTF-8 BOM kept, so the editor's verbatim save keeps it.
  const contents = yield* readNormalizedFile(fs, target);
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
  project: string | undefined,
  target: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const named = isAbsolute(target)
    ? target
    : (yield* inProject(project, target)).named;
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
  project: string | undefined,
  inputPath: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const { root, target } = yield* resolveExisting(project, inputPath).pipe(
    Effect.catchIf(meansAbsent, () =>
      Effect.fail(new Rejected({ reason: 'No such file in the project.' })),
    ),
  );
  if (
    relative(root, target)
      .split(sep)
      .some((name) => name.startsWith('.'))
  )
    return yield* new Rejected({
      reason:
        'A page cannot read a file or folder whose name starts with a dot.',
    });
  const extension = extname(target).toLowerCase();
  const mimeType =
    IMAGE_TYPES[extension] ??
    (extension === '.js' || extension === '.mjs'
      ? 'text/javascript'
      : 'application/octet-stream');
  const bytes = yield* fs.readFile(target);
  return {
    kind: 'data',
    url: `data:${mimeType};base64,${Base64.encode(bytes)}`,
  } satisfies HostOutcome;
});

/**
 * Answer one `workspaceFile` action on the open project's folder. Every
 * failure is the request's `Rejected` answer, which the editor shows: a
 * filesystem failure in its own words. `write` is the session's writer of
 * project files (`GuiSession.writeFile`).
 */
export const answerWorkspaceFile = Effect.fn('answerWorkspaceFile')(
  function* (
    project: string | undefined,
    action: WorkspaceFileAction,
    write: WriteProjectFile,
  ): Effect.fn.Return<
    HostOutcome,
    Rejected | PlatformError.PlatformError,
    FileSystem.FileSystem | Path.Path
  > {
    switch (action.kind) {
      case 'list':
        return {
          kind: 'entries',
          entries: yield* listDirectory(project, action.directory),
        };
      case 'read':
        return yield* readFile(project, action.path);
      case 'readImage':
        return yield* readImage(project, action.path);
      case 'readData':
        return yield* readData(project, action.path);
      case 'write':
        return yield* writeFile(
          project,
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
