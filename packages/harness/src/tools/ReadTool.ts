// Third-party imports
import { Effect, FileSystem, Option, Schema, ScopedRef } from 'effect';

// Local imports
import { inRunSession } from '@agent/runtime/RunCall';
import { ToolContext } from '@tools/core/ToolTypes';
import { ToolError, type ToolResult } from '@shared/schemas';
import {
  fileReadFailure,
  resolveToolPath,
  type ToolPathResolution,
} from '@tools/pathResolution';
import {
  ATTACHMENT_MAX_BYTES,
  buildBytesAttachment,
  buildFileAttachment,
} from '@tools/attachments';
import {
  formatFileView,
  LineRangeSchema,
  READ_FILE_MAX_LINES,
} from '@tools/formatting';
import { parseEml } from '@tools/emlParser';
import { formatBytes, formatCount } from '@utils/text/stringUtils';
import { hasExtension } from '@utils/core/pathBasics';
import {
  getMimeType,
  isOfficeDocument,
  isViewableImageMimeType,
} from '@utils/files/mimeUtils';

// Local file imports
import { defineTool } from './core/definition';
import { optionalInput, toolPathField } from './core/inputSchema';

const ReadInputSchema = Schema.Struct({
  path: toolPathField,
  range: optionalInput(
    LineRangeSchema,
    'Optional inclusive line range to read. Supported for text files only.',
  ),
});

type ReadInput = typeof ReadInputSchema.Type;

type AttachmentKind = 'pdf' | 'image' | 'audio';

const ATTACHMENT_COPY: Record<
  AttachmentKind,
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

const attachmentProtocol = inRunSession(({ run }) =>
  Effect.map(ScopedRef.get(run.model), ({ origin }) => origin.protocol),
);

const read = Effect.fn('ReadFileTool.execute')(function* (
  input: ReadInput,
): Effect.fn.Return<ToolResult, Error, ToolContext | FileSystem.FileSystem> {
  const call = yield* ToolContext;
  const resolved = yield* resolveToolPath(call.env, input.path);
  const displayPath = resolved.display;

  const fs = yield* FileSystem.FileSystem;
  // No model takes an office document as an attachment (the stored media
  // routes deliver PDFs, images and audio), so it is refused here rather
  // than attached and dropped. An office extension names a container
  // format, but `.key` is also a PEM or GPG key: a file whose first bytes
  // open no office container is read as the text it is.
  if (
    isOfficeDocument(resolved.absolute) &&
    (yield* startsAsOfficeContainer(fs, resolved.absolute))
  )
    return yield* new ToolError(
      `${displayPath} is an office document, which read_file cannot give a model; convert it to text or PDF first (for example with pandoc or LibreOffice through bash).`,
    );
  const attachmentKind = getAttachmentConfig(resolved.absolute);
  if (attachmentKind)
    return yield* returnBinaryAttachment(input, attachmentKind, resolved);

  const unreadable = fileReadFailure(displayPath);
  if (!hasExtension(resolved.absolute, '.eml'))
    return yield* formatFileView({
      path: displayPath,
      content: { fs, file: resolved.absolute },
      range: input.range,
    }).pipe(Effect.mapError(unreadable));

  const stats = yield* fs
    .stat(resolved.absolute)
    .pipe(Effect.mapError(unreadable));
  if (Number(stats.size) > ATTACHMENT_MAX_BYTES) {
    return yield* new ToolError(
      `EML file exceeds the maximum size of ${formatBytes(ATTACHMENT_MAX_BYTES)}.`,
    );
  }
  // Each MIME part names its own charset. Decode it before selecting lines.
  const { text, images } = yield* parseEml(
    yield* fs.readFile(resolved.absolute).pipe(Effect.mapError(unreadable)),
  );
  const result = yield* formatFileView({
    path: displayPath,
    content: text,
    range: input.range,
  });

  if (images.length === 0) return result;
  const protocol = yield* attachmentProtocol;
  return {
    ...result,
    files: images.map((img) =>
      buildBytesAttachment(
        {
          path: img.filename,
          mimeType: img.mimeType,
          bytes: img.bytes,
          description: `Image attachment from email: ${img.filename}`,
        },
        protocol,
      ),
    ),
  };
});

function getAttachmentConfig(filePath: string): AttachmentKind | null {
  // The type is read from the extension whatever its case.
  const mimeType = getMimeType(filePath);

  if (mimeType === 'application/pdf') {
    return 'pdf';
  }

  if (isViewableImageMimeType(mimeType)) {
    return 'image';
  }

  if (mimeType?.startsWith('audio/')) {
    return 'audio';
  }

  return null;
}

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

const returnBinaryAttachment = Effect.fn('ReadFileTool.returnBinaryAttachment')(
  function* (
    input: ReadInput,
    kind: AttachmentKind,
    resolved: ToolPathResolution,
  ): Effect.fn.Return<
    Extract<ToolResult, { status: 'executed' }>,
    Error,
    ToolContext | FileSystem.FileSystem
  > {
    const copy = ATTACHMENT_COPY[kind];
    const attachment = yield* buildFileAttachment(
      resolved,
      `${copy.label} returned by read_file tool.`,
      yield* attachmentProtocol,
    );

    const baseSummary = `Attached ${copy.label} ${attachment.path}.`;
    const summary = input.range
      ? `${baseSummary} Ignored requested line range because ${copy.plural} are binary.`
      : baseSummary;
    const output = input.range
      ? `Line ranges are not supported when reading ${copy.plural}. ${copy.coreOutput}`
      : copy.coreOutput;

    return { status: 'executed', summary, output, files: [attachment] };
  },
);

export const ReadFileTool = defineTool({
  name: 'read_file',
  lane: 'parallel',
  description: `Read a text file, optionally with an inclusive line range. Each line starts with its number and a tab, and one call returns at most ${formatCount(READ_FILE_MAX_LINES)} lines. PDFs, images, and audio are returned as attachments without line ranges. Supported formats depend on the model and access route.`,
  schema: ReadInputSchema,
  execute: read,
});
