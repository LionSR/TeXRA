/**
 * Media input for the run loop: attached files become the package's
 * base64 input parts, gated by what the bound model accepts. The package
 * models media in the request; this is the one place file bytes are read.
 *
 * Failure policy: a file the model cannot take is a text part of the message
 * it was attached to, saying so ({@link skippedMediaPart}): the model is
 * told, in the row that carries the message. A file that cannot be read or
 * classified fails the read. The caller decides what a failed read means for
 * its message: the run loop fails the opening message loudly (a program's
 * child included), and a follow-up's send is refused (`attachedMedia`:
 * its media is read once, as it is sent, and stored by address). Nothing
 * drops an attachment silently.
 */
import { Effect, Exit, FileSystem, type PlatformError } from 'effect';

import { pathToLocationIn } from '@common/storage/fileLocation';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import { Settings, type ConfigProvider } from '@shared/config/settings';
import { MAX_IMAGE_DIMENSION_SETTING } from '@shared/state/stateSettings';
import {
  fileLocationDisplayPath,
  type FileLocation,
  type MediaAttachmentKind,
  type StoredMedia,
  type StoredMediaPart,
  type ToolFileAttachment,
  type ToolResultPayload,
} from '@shared/schemas';
import type { DraftBlob } from '@shared/session/historyTurns';
import { Rejected } from '@shared/session/runtimeRequest';
import { blobAddress } from '@utils/core/idHash';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { getBasename, getExtensionLowercase } from '@utils/core/pathBasics';
import { getMimeType, isImageMimeType } from '@utils/files/mimeUtils';
import {
  getBase64EncodedMedia,
  MediaConversionFailed,
  rasterizePdfPages,
  toBase64,
} from './img';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import {
  IMAGE_LIMITS,
  takesImageInput,
  takesImageType,
  TurnProtocolSchema,
  type InputPart,
} from '@texra-ai/llm';
import type { BoundModel } from '../modelAccess/ModelAccess';

/** What decides which media a model is sent: the media its configuration
 *  takes, and the image types its wire protocol does. */
interface MediaModel {
  readonly config: {
    readonly capabilities: {
      readonly supportsVision: boolean;
      readonly supportsNativePdf: boolean;
      readonly supportsNativeAudio: boolean;
    };
  };
  readonly origin: { readonly protocol: typeof TurnProtocolSchema.Type };
}

/** Why an attached file could not become input: a medium no tool can
 *  convert, or a read the filesystem refused. */
export type MediaReadError =
  | MediaConversionFailed
  | PlatformError.PlatformError;

interface MediaInputParts {
  readonly parts: readonly InputPart[];
  /** What was inserted, for the transcript's attachment badges. */
  readonly kinds: readonly MediaAttachmentKind[];
}

/** The longest side an image is sent at: the project's setting, within what
 *  the protocol accepts (`wireLimit`). */
const imageSideLimit = (config: ConfigProvider, wireLimit: number) =>
  Math.min(Settings.getConfig(config, MAX_IMAGE_DIMENSION_SETTING), wireLimit);

/** What the model is told, in the message's own row, of a file it was
 *  attached but not sent: the file's name and why. */
export const skippedMediaPart = (name: string, why: string): InputPart => ({
  kind: 'text',
  text: `[Attachment ${name} was not sent: ${why}]`,
});

/** A PDF as page images, for a model that takes images but no PDF; pages
 *  past what the image tool renders are told as a text part after them. */
const pdfPageParts = Effect.fn('mediaInput.pdfPages')(function* (
  path: string,
  display: string,
) {
  const { pages, pageCount } = yield* rasterizePdfPages(path).pipe(
    Effect.mapError(
      (cause) =>
        new MediaConversionFailed({
          message: `Failed to process PDF file as image: ${display}: ${cause.message}`,
          cause,
        }),
    ),
  );
  const parts: InputPart[] = pages.map((base64) => ({
    kind: 'image',
    mimeType: 'image/png',
    base64,
  }));
  if (pages.length < pageCount)
    parts.push({
      kind: 'text',
      text: `[Attachment ${display}: only pages 1-${pages.length} of ${pageCount} were sent]`,
    });
  return parts;
});

/**
 * A stored PDF's bytes as page images, for a model that takes images but
 * no PDF: the image tool reads them from a temp file removed after.
 */
export const storedPdfPages = Effect.fn('mediaInput.storedPdfPages')(function* (
  name: string,
  base64: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* fs.makeTempFileScoped({ suffix: '.pdf' });
  yield* fs.writeFile(path, Buffer.from(base64, 'base64'));
  return yield* pdfPageParts(path, name);
}, Effect.scoped);

/**
 * Read one media file into input parts. A PDF is a native document when the
 * model accepts one, page images otherwise; audio only where the model takes
 * it natively. A file the model cannot take is a text part saying so, never
 * silently dropped.
 */
const partsForFile = Effect.fn('mediaInput.file')(function* (
  location: FileLocation,
  { config: { capabilities }, origin }: MediaModel,
  maxImageDimension: number,
): Effect.fn.Return<
  MediaInputParts,
  MediaReadError,
  FileSystem.FileSystem | ChildProcessSpawner
> {
  const path = location.absolutePath;
  const display = fileLocationDisplayPath(location);
  const mimeType = getMimeType(path);
  const ext = getExtensionLowercase(path);
  const skipped = (what: string): MediaInputParts => ({
    parts: [skippedMediaPart(display, `the model does not accept ${what}`)],
    kinds: [],
  });
  if (ext === '.pdf') {
    if (!capabilities.supportsVision) return skipped('documents');
    // A model that takes a PDF natively is handed the file's bytes as they
    // are, so the local page count is only needed to rasterize: it is read
    // after this branch, never before, so a PDF the image tool cannot read still
    // reaches a model that could read it.
    if (capabilities.supportsNativePdf) {
      const base64 = yield* getBase64EncodedMedia(path, maxImageDimension);
      return {
        parts: [{ kind: 'document', mimeType: 'application/pdf', base64 }],
        kinds: ['document'],
      };
    }
    return { parts: yield* pdfPageParts(path, display), kinds: ['document'] };
  }
  if (mimeType !== null && mimeType.startsWith('audio/')) {
    if (!capabilities.supportsNativeAudio) return skipped('audio');
    const base64 = yield* getBase64EncodedMedia(path, maxImageDimension);
    return { parts: [{ kind: 'audio', mimeType, base64 }], kinds: [] };
  }
  if (!isImageMimeType(mimeType) || mimeType === null) {
    return yield* new MediaConversionFailed({
      message: `Unsupported media file: ${display} (${ext || 'no extension'})`,
    });
  }
  if (!capabilities.supportsVision) return skipped('images');
  if (!takesImageType(origin.protocol, mimeType))
    return skipped(`${mimeType} images`);
  const base64 = yield* getBase64EncodedMedia(path, maxImageDimension);
  if (!takesImageInput(origin.protocol, { mimeType, base64 }))
    return skipped(`this ${mimeType} image`);
  return { parts: [{ kind: 'image', mimeType, base64 }], kinds: ['image'] };
});

/**
 * Input parts for a list of attached files, in order, for the model `bound`:
 * what it accepts, and images within its protocol's size limit. `config` is
 * the configuration of the run's own session, held as data: the image size
 * setting answers for that project, not for whichever roots the calling
 * fiber carries.
 */
export const mediaInputParts = Effect.fn('mediaInput')(function* (
  locations: readonly FileLocation[],
  bound: Pick<BoundModel, 'config' | 'origin'>,
  config: ConfigProvider,
): Effect.fn.Return<
  MediaInputParts,
  MediaReadError,
  FileSystem.FileSystem | ChildProcessSpawner
> {
  const maxImageDimension = imageSideLimit(
    config,
    IMAGE_LIMITS[bound.origin.protocol].maxDimension,
  );
  // Files load at once; the parts keep the attachment order.
  const loaded = yield* Effect.forEach(
    locations,
    (location) => partsForFile(location, bound, maxImageDimension),
    { concurrency: 4 },
  );
  return {
    parts: loaded.flatMap((file) => file.parts),
    kinds: loaded.flatMap((file) => file.kinds),
  };
});

/**
 * What a message attaches, as its row names it (none: nothing): a file is
 * read here, once, where it enters, its bytes stored under their address with
 * the row. The stored bytes may reach any binding (a model switch, a fork),
 * so an image is resized to the project's limit within every protocol's; media the
 * store holds already (a fork's) is linked. A file that is missing, empty
 * or of no medium a model takes refuses the send.
 */
export const attachedMedia = Effect.fn('mediaInput.attached')(
  function* (
    entries: readonly (string | StoredMedia)[],
    roots: Pick<WorkspaceRoots, 'workspace' | 'config'>,
  ): Effect.fn.Return<
    { readonly media?: StoredMedia[]; readonly blobs?: DraftBlob[] },
    MediaReadError,
    FileSystem.FileSystem | ChildProcessSpawner
  > {
    if (entries.length === 0) return {};
    const maxImageDimension = imageSideLimit(
      roots.config,
      Math.min(
        ...Object.values(IMAGE_LIMITS).map((limits) => limits.maxDimension),
      ),
    );
    const read = yield* Effect.forEach(
      entries,
      Effect.fnUntraced(function* (entry) {
        if (typeof entry !== 'string')
          return { media: entry, blob: { digest: entry.digest } };
        const path = pathToLocationIn(roots.workspace, entry).absolutePath;
        const mimeType = getMimeType(path);
        const unsupported = new MediaConversionFailed({
          message: `Unsupported media file: ${entry}`,
        });
        if (mimeType === null) return yield* unsupported;
        const base64 = yield* getBase64EncodedMedia(path, maxImageDimension);
        const digest = blobAddress(base64);
        if (
          !TurnProtocolSchema.literals.some((protocol) =>
            storedMediaPart(mimeType, digest, base64, {
              config: { capabilities: EVERY_MEDIUM },
              origin: { protocol },
            }),
          )
        )
          return yield* unsupported;
        return {
          media: { name: getBasename(path), mimeType, digest },
          blob: { digest, text: base64 },
        };
      }),
      { concurrency: 4 },
    );
    return {
      media: read.map((entry) => entry.media),
      blobs: read.map((entry) => entry.blob),
    };
  },
  Effect.mapError((error) => new Rejected({ reason: error.message })),
);
/** Every medium taken: with each protocol in turn, what a stored attachment
 *  may be. */
const EVERY_MEDIUM: MediaModel['config']['capabilities'] = {
  supportsVision: true,
  supportsNativePdf: true,
  supportsNativeAudio: true,
};

/**
 * Bytes the store holds under `digest` (`base64`, a captured attachment),
 * as the history's part naming them, or null when the binding carries no
 * such attachment inline: an image is asked about with its bytes. Null is a degradation the model can't see, so the
 * caller names it in the transcript. An upload is no way around it: a file
 * id only ever stands in for bytes the binding already takes.
 */
export function storedMediaPart(
  mimeType: string,
  digest: string,
  base64: string,
  { config: { capabilities }, origin }: MediaModel,
): StoredMediaPart | null {
  if (mimeType === 'application/pdf') {
    return capabilities.supportsVision && capabilities.supportsNativePdf
      ? { kind: 'document', mimeType, digest }
      : null;
  }
  if (isImageMimeType(mimeType)) {
    return capabilities.supportsVision &&
      takesImageInput(origin.protocol, { mimeType, base64 })
      ? { kind: 'image', mimeType, digest }
      : null;
  }
  if (mimeType.startsWith('audio/')) {
    return capabilities.supportsNativeAudio
      ? { kind: 'audio', mimeType, digest }
      : null;
  }
  return null;
}

/**
 * Attachment bytes captured as immutable content before the result commits:
 * from the tool's own payload when it carried one, from the path otherwise,
 * each stored under its address with the result's row; one a script relays
 * by address is linked. A capture failure records the omission and its
 * reason.
 */
export const captureAttachments = Effect.fn('toolUse.captureAttachments')(
  function* (
    attachments: readonly ToolFileAttachment[],
    workspaceRoot: string | undefined,
  ): Effect.fn.Return<
    {
      readonly attachments: ToolResultPayload['attachments'];
      readonly blobs: readonly DraftBlob[];
    },
    never,
    FileSystem.FileSystem
  > {
    const fs = yield* FileSystem.FileSystem;
    const captured: ToolResultPayload['attachments'][number][] = [];
    const blobs: DraftBlob[] = [];
    for (const attachment of attachments) {
      const base = {
        path: attachment.path,
        mimeType: attachment.mimeType,
        ...(attachment.description !== undefined
          ? { description: attachment.description }
          : {}),
      };
      if (attachment.digest !== undefined) {
        blobs.push({ digest: attachment.digest });
        captured.push({
          ...base,
          content: { kind: 'stored', digest: attachment.digest },
        });
        continue;
      }
      const inline =
        attachment.base64Data ||
        (attachment.bytes ? toBase64(attachment.bytes) : '');
      const read =
        inline !== ''
          ? Exit.succeed(inline)
          : yield* Effect.exit(
              fs
                .readFile(
                  pathToLocationIn(workspaceRoot, attachment.path).absolutePath,
                )
                .pipe(Effect.map(toBase64)),
            );
      if (Exit.isSuccess(read)) {
        const digest = blobAddress(read.value);
        blobs.push({ digest, text: read.value });
        captured.push({ ...base, content: { kind: 'stored', digest } });
      } else
        captured.push({
          ...base,
          content: {
            kind: 'metadata-only',
            reason: toErrorMessage(read.cause),
          },
        });
    }
    return { attachments: captured, blobs };
  },
);
