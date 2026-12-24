// Third-party imports
import { Effect, FileSystem, Option, Schema } from 'effect';

// Local imports
import { ToolContext } from '@tools/core/ToolTypes';
import { ToolError, type ToolResult } from '@shared/schemas';
import { fileReadFailure, resolveToolPath } from '@tools/pathResolution';
import {
  formatFileView,
  type LineRange,
  LineRangeSchema,
  READ_FILE_MAX_LINES,
} from '@builtins/formatting';
import { parseEml } from '@builtins/emlParser';
import { formatBytes, formatCount } from '@utils/text/stringUtils';
import { hasExtension } from '@utils/core/pathBasics';
import {
  getMimeType,
  isOfficeDocument,
  mediumOf,
  type Medium,
} from '@utils/files/mimeUtils';

// Local file imports
import { defineTool } from '@tools/core/definition';
import type { ToolAnswer } from '@tools/core/result';
import { optionalInput, toolPathField } from '@tools/core/inputSchema';

const ReadInputSchema = Schema.Struct({
  path: toolPathField,
  range: optionalInput(
    LineRangeSchema,
    'Optional inclusive line range to read. Supported for text files only.',
  ),
});

type ReadInput = typeof ReadInputSchema.Type;

const ATTACHMENT_COPY: Record<
  Medium,
  {
    label: string;
    /** What the files of the kind are called, for the line-range note. */
    plural: string;
    coreOutput: string;
  }
> = {
  pdf: {
    label: 'PDF',
    plural: 'PDFs',
    coreOutput:
      'Returned the PDF as an attachment. Inspect its pages if PDF input is supported.',
  },
  image: {
    label: 'Image',
    plural: 'images',
    coreOutput:
      'Returned the image as a file attachment. Vision-capable models can analyze the visual content directly.',
  },
  audio: {
    label: 'Audio',
    plural: 'audio files',
    coreOutput:
      'Returned the audio as a file attachment. Models with audio input can listen to it directly.',
  },
};

/** The largest file read as an attachment or parsed as an email. */
const MAX_READ_BYTES = 15 * 1024 * 1024;

/** A file as a tool reads it: the path its filesystem opens, and the path
 *  its result and errors name. */
interface ViewedFile {
  readonly path: string;
  readonly display: string;
}

/** The bytes of a file read whole, as an attachment or an email: one over
 *  {@link MAX_READ_BYTES} is refused before it is read. */
const boundedBytes = Effect.fn('viewFile.boundedBytes')(function* (
  fs: FileSystem.FileSystem,
  file: ViewedFile,
) {
  const unreadable = fileReadFailure(file.display);
  const { size } = yield* fs.stat(file.path).pipe(Effect.mapError(unreadable));
  if (size > BigInt(MAX_READ_BYTES))
    return yield* new ToolError(
      `${file.display} exceeds the ${formatBytes(MAX_READ_BYTES)} a file is read whole up to.`,
    );
  return yield* fs.readFile(file.path).pipe(Effect.mapError(unreadable));
});

/**
 * What reading a file gives a model, for every tool that shows one (read_file
 * and the executions tool's run and workspace files): an office document is
 * refused, a PDF, image or audio file is attached whole, an email is its
 * decoded text with its images attached, and any other file is its lines.
 */
export const viewFile = Effect.fn('viewFile')(function* (
  fs: FileSystem.FileSystem,
  file: ViewedFile,
  range: LineRange | null | undefined,
): Effect.fn.Return<ToolAnswer<never>, Error> {
  const { path, display } = file;
  // No model takes an office document as an attachment (the stored media
  // routes deliver PDFs, images and audio), so it is refused here rather
  // than attached and dropped. An office extension names a container
  // format, but `.key` is also a PEM or GPG key: a file whose first bytes
  // open no office container is read as the text it is.
  if (isOfficeDocument(path) && (yield* startsAsOfficeContainer(fs, path)))
    return yield* new ToolError(
      `${display} is an office document, which cannot be given to a model; convert it to text or PDF first (for example with pandoc or LibreOffice through bash).`,
    );
  const mimeType = getMimeType(path);
  const medium = mediumOf(mimeType);
  if (mimeType !== null && medium !== null) {
    const copy = ATTACHMENT_COPY[medium];
    const attached = `Attached ${copy.label} ${display}.`;
    return {
      status: 'executed',
      summary: range
        ? `${attached} Ignored requested line range because ${copy.plural} are binary.`
        : attached,
      output: range
        ? `Line ranges are not supported when reading ${copy.plural}. ${copy.coreOutput}`
        : copy.coreOutput,
      files: [
        {
          path: display,
          mimeType,
          bytes: yield* boundedBytes(fs, file),
          description: `${copy.label} read whole from ${display}.`,
        },
      ],
    };
  }

  if (!hasExtension(path, '.eml'))
    return yield* formatFileView({
      path: display,
      content: { fs, file: path },
      range,
    }).pipe(Effect.mapError(fileReadFailure(display)));

  // Each MIME part names its own charset. Decode it before selecting lines.
  const { text, images } = yield* parseEml(yield* boundedBytes(fs, file));
  const result = yield* formatFileView({ path: display, content: text, range });
  if (images.length === 0) return result;
  return {
    ...result,
    files: images.map(({ filename, mimeType, bytes }) => ({
      path: filename,
      mimeType,
      bytes,
      description: `Image attachment from email: ${filename}`,
    })),
  };
});

const read = Effect.fn('ReadFileTool.execute')(function* (
  input: ReadInput,
): Effect.fn.Return<ToolResult, Error, ToolContext | FileSystem.FileSystem> {
  const resolved = yield* resolveToolPath((yield* ToolContext).env, input.path);
  return yield* viewFile(
    yield* FileSystem.FileSystem,
    { path: resolved.absolute, display: resolved.display },
    input.range,
  );
});

/** The signatures every office format (`isOfficeDocument`) starts with:
 *  a zip (OOXML, OpenDocument, iWork), an OLE compound file (`.doc`, `.xls`,
 *  `.ppt`) or RTF's `{\\rtf`, also after a UTF-8 byte-order mark. */
const OFFICE_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04],
  [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
  [0x7b, 0x5c, 0x72, 0x74, 0x66],
  [0xef, 0xbb, 0xbf, 0x7b, 0x5c, 0x72, 0x74, 0x66],
] as const;

/** Whether the file's first bytes are an office container's. Only the
 *  signature's bytes are read. A file that cannot be opened counts as
 *  none, so the text read reports why it is missing or unreadable. */
const startsAsOfficeContainer = (fs: FileSystem.FileSystem, path: string) =>
  Effect.scoped(
    Effect.flatMap(fs.open(path), (file) => file.readAlloc(8)),
  ).pipe(
    Effect.map((head) =>
      Option.match(head, {
        onNone: () => false,
        onSome: (bytes) =>
          OFFICE_SIGNATURES.some((signature) =>
            signature.every((byte, index) => bytes[index] === byte),
          ),
      }),
    ),
    Effect.catch(() => Effect.succeed(false)),
  );

export const ReadFileTool = defineTool({
  name: 'read_file',
  lane: 'parallel',
  description: `Read a text file, optionally with an inclusive line range. Each line starts with its number and a tab, and one call returns at most ${formatCount(READ_FILE_MAX_LINES)} lines. PDFs, images, and audio are returned as attachments without line ranges. Supported formats depend on the model and access route.`,
  schema: ReadInputSchema,
  execute: read,
});
