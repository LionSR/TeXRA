// Third-party imports
import { Effect, FileSystem, Result } from 'effect';
import { imageSize } from 'image-size';
import { IMAGE_LIMITS, type TurnProtocolSchema } from '@texra-ai/llm';

// Local imports
import { ToolError, type ToolFileAttachment } from '@shared/schemas';
import {
  fileReadFailure,
  type ToolPathResolution,
} from '@tools/pathResolution';
import { getMimeType, isImageMimeType } from '@utils/files/mimeUtils';
import { formatBytes } from '@utils/text/stringUtils';

/** The largest file read as an attachment or parsed as an email. */
export const ATTACHMENT_MAX_BYTES = 15 * 1024 * 1024;

/** Whether `bytes` are an image with a side longer than `limit`. Bytes
 *  image-size cannot read (an unrecognized format, truncated data) have no
 *  dimensions, so they are not oversized. */
function isOversizedImage(bytes: Uint8Array, limit: number): boolean {
  const size = Result.try(() => imageSize(bytes));
  return (
    Result.isSuccess(size) &&
    (size.success.width > limit || size.success.height > limit)
  );
}

interface BuildBytesAttachmentOptions {
  /** Display path surfaced to the model. */
  path: string;
  mimeType: string;
  bytes: Uint8Array;
  /** Description surfaced to the model. */
  description: string;
}

/**
 * Package in-memory bytes as a tool attachment.
 *
 * An image whose longest side exceeds the many-image limit of the protocol
 * the call's run is bound to is reduced to metadata: a tool result may be one
 * of many images in later requests, and an oversized one fails each of them
 * with a 400 no retry fixes. Downstream handlers fall back to a read_file
 * hint.
 */
export function buildBytesAttachment(
  { path, mimeType, bytes, description }: BuildBytesAttachmentOptions,
  protocol: typeof TurnProtocolSchema.Type,
): ToolFileAttachment {
  const limit = IMAGE_LIMITS[protocol].manyImageMaxDimension;
  if (isImageMimeType(mimeType) && isOversizedImage(bytes, limit))
    return {
      path,
      mimeType,
      description: `${description}: Image exceeds ${limit}px dimension limit; binary data stripped`,
    };
  return { path, mimeType, bytes, description };
}

/**
 * Build a tool attachment by reading a resolved workspace file and packaging
 * metadata.
 */
export const buildFileAttachment = Effect.fn('buildFileAttachment')(function* (
  path: ToolPathResolution,
  description: string,
  protocol: typeof TurnProtocolSchema.Type,
): Effect.fn.Return<ToolFileAttachment, ToolError, FileSystem.FileSystem> {
  const { display } = path;
  const fs = yield* FileSystem.FileSystem;
  const unreadable = fileReadFailure(display);
  const stats = yield* fs.stat(path.absolute).pipe(Effect.mapError(unreadable));

  if (stats.size > BigInt(ATTACHMENT_MAX_BYTES)) {
    return yield* new ToolError(
      `Attachment ${display} exceeds the maximum size of ${formatBytes(ATTACHMENT_MAX_BYTES)}.`,
    );
  }

  const bytes = yield* fs
    .readFile(path.absolute)
    .pipe(Effect.mapError(unreadable));

  return buildBytesAttachment(
    {
      path: display,
      mimeType: getMimeType(path.fsPath) ?? 'application/octet-stream',
      bytes,
      description,
    },
    protocol,
  );
});
