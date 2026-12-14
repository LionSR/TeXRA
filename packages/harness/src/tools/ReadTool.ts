// Third-party imports
import { Effect, FileSystem, Option, Schema } from 'effect';

// Local imports
import { ToolContext } from '@tools/core/ToolTypes';
import { ToolError, type ToolResult } from '@shared/schemas';
import {
  resolveToolPath,
  type ToolPathResolution,
} from '@tools/pathResolution';
import {
  ATTACHMENT_MAX_BYTES,
  buildBytesAttachment,
  buildFileAttachment,
} from '@tools/attachments';
import { formatFileView, LineRangeSchema } from '@tools/formatting';
import { parseEml } from '@tools/emlParser';
import { readNormalizedFile } from '@utils/files/fsDurability';
import { formatBytes, splitContentLines } from '@utils/text/stringUtils';
import { hasExtension, getExtensionLowercase } from '@utils/core/pathBasics';
import {
  getMimeType,
  isViewableImageMimeType,
  OFFICE_EXTENSIONS,
  OFFICE_MIME_TYPES,
} from '@utils/files/mimeUtils';

// Local file imports
import { defineTool } from './core/definition';
import { optionalInput } from './core/inputSchema';

const ReadInputSchema = Schema.Struct({
  path: Schema.String.annotate({
    description:
      'Absolute path or path relative to the run’s working directory.',
  }),
  range: optionalInput(
    LineRangeSchema,
    'Optional inclusive line range to read. Supported for text files only.',
  ),
});

type ReadInput = typeof ReadInputSchema.Type;

type AttachmentKind = 'pdf' | 'image' | 'document';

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
  document: {
    label: 'Document',
    plural: 'office documents',
    coreOutput:
      'Returned the document as a file attachment. Models with file input support can extract and analyze the document content.',
  },
};

const read = Effect.fn('ReadFileTool.execute')(function* (
  input: ReadInput,
): Effect.fn.Return<ToolResult, Error, ToolContext | FileSystem.FileSystem> {
  const call = yield* ToolContext;
  const resolved = yield* resolveToolPath(call.env, input.path);
  const displayPath = resolved.display;

  const fs = yield* FileSystem.FileSystem;
  const attachmentKind = getAttachmentConfig(resolved.absolute);
  // An office extension names a container format, but `.key` is also a PEM
  // or GPG key: a file whose first bytes open no office container is read
  // as the text it is.
  if (
    attachmentKind &&
    (attachmentKind !== 'document' ||
      (yield* startsAsOfficeContainer(fs, resolved.absolute)))
  )
    return yield* returnBinaryAttachment(input, attachmentKind, resolved);

  // EML files use complex MIME encoding (multipart, base64, quoted-printable).
  // Parse into readable text and extract image attachments for vision models.
  const isEml = hasExtension(resolved.absolute, '.eml');
  if (isEml) {
    const stats = yield* fs.stat(resolved.absolute);
    // Guard against very large EML files exhausting memory during parsing.
    if (Number(stats.size) > ATTACHMENT_MAX_BYTES) {
      return yield* new ToolError(
        `EML file exceeds the maximum size of ${formatBytes(ATTACHMENT_MAX_BYTES)}.`,
      );
    }
  }
  // An email goes to the MIME parser as bytes: each part names its own
  // charset, which a UTF-8 read of the file would already have destroyed.
  // Any other file is the read the edit tools make, so a line read here is a
  // line an edit can match, a leading BOM included.
  const { text, images: emlImages } = isEml
    ? yield* parseEml(yield* fs.readFile(resolved.absolute))
    : {
        text: yield* readNormalizedFile(fs, resolved.absolute),
        images: [],
      };
  const lines = splitContentLines(text);

  const result = formatFileView({
    path: displayPath,
    lines,
    range: input.range,
  });

  if (emlImages.length === 0) return result;
  return {
    ...result,
    files: yield* Effect.forEach(emlImages, (img) =>
      buildBytesAttachment({
        path: img.filename,
        mimeType: img.mimeType,
        bytes: img.bytes,
        description: `Image attachment from email: ${img.filename}`,
      }),
    ),
  };
});

function getAttachmentConfig(filePath: string): AttachmentKind | null {
  const mimeType = getMimeType(filePath)?.toLowerCase();
  // Keep extension detection case-insensitive so users can reference files regardless of casing.
  const extension = getExtensionLowercase(filePath);

  if (mimeType === 'application/pdf' || extension === '.pdf') {
    return 'pdf';
  }

  if (isViewableImageMimeType(mimeType)) {
    return 'image';
  }

  // Office documents are binary formats that cannot be read as text.
  // Return them as attachments so models with file input support can process them.
  if (
    OFFICE_EXTENSIONS.includes(extension) ||
    OFFICE_MIME_TYPES.has(mimeType ?? '')
  ) {
    return 'document';
  }

  return null;
}

/** The signatures every office format in `OFFICE_EXTENSIONS` starts with:
 *  a zip (OOXML, OpenDocument, iWork), an OLE compound file (`.doc`, `.xls`,
 *  `.ppt`) or RTF's `{\\rtf`. */
const OFFICE_SIGNATURES = [
  [0x50, 0x4b, 0x03, 0x04],
  [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1],
  [0x7b, 0x5c, 0x72, 0x74, 0x66],
] as const;

/** Whether the file's first bytes are an office container's. Only the
 *  signature's bytes are read. A file that cannot be opened counts as one,
 *  so the attachment read reports why it is missing or unreadable. */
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
    Effect.catch(() => Effect.succeed(true)),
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
  replay: 'safe',
  lane: 'parallel',
  description:
    'Read a text file, optionally with an inclusive line range. PDFs, images, and office documents are returned as attachments without line ranges. Supported formats depend on the model and access route.',
  schema: ReadInputSchema,
  execute: read,
});
