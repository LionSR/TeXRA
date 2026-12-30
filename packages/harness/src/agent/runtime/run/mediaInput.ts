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
import { Effect, FileSystem, type PlatformError, Result } from 'effect';
import { imageSize } from 'image-size';

import { withLogChannel } from '@logger/effectLog';
import { pathToLocationIn } from '@common/storage/fileLocation';
import type { MessageMedia } from '@agent/followUp/Inbox';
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
import { Rejected, type RuntimeCommand } from '@shared/session/runtimeRequest';
import { rowBlobs } from '@common/storage/textBlob';
import { ensureError } from '@utils/errors/errorMessage';
import { getBasename, getExtensionLowercase } from '@utils/core/pathBasics';
import { getMimeType, mediumOf } from '@utils/files/mimeUtils';
import {
  getBase64EncodedMedia,
  MediaConversionFailed,
  rasterizePdfPages,
  toBase64,
} from '@utils/files/mediaConversion';
import type { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import {
  IMAGE_LIMITS,
  takesAudioType,
  takesImageInput,
  takesImageType,
  TurnProtocolSchema,
  type InputPart,
} from '@texra-ai/llm';
import type { BoundModel } from '../modelAccess/ModelAccess';

/** What decides which media a model is sent: the media its configuration
 *  takes, and the image and audio types its wire protocol does. */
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
  Math.min(Settings.get(config, MAX_IMAGE_DIMENSION_SETTING), wireLimit);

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
const storedPdfPages = Effect.fn('mediaInput.storedPdfPages')(function* (
  name: string,
  base64: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* fs.makeTempFileScoped({ suffix: '.pdf' });
  yield* fs.writeFile(path, Buffer.from(base64, 'base64'));
  return yield* pdfPageParts(path, name);
}, Effect.scoped);

/** How the bound model takes a medium, decided by its type: as itself, a
 *  PDF as page images where the model takes images but no PDF, or not at
 *  all, saying what it does not accept. An image's bytes still decide
 *  ({@link takesImageInput}). The one rule for a file read by path and for
 *  stored bytes, so an attached message, a read file and a tool's result
 *  reach a model alike. */
type MediaRoute =
  | { readonly as: 'document' | 'pages' | 'audio' | 'image' }
  | { readonly as: 'none'; readonly what: string };

function mediaRoute(
  mimeType: string,
  { config: { capabilities }, origin }: MediaModel,
): MediaRoute {
  switch (mediumOf(mimeType)) {
    case 'pdf':
      if (!capabilities.supportsVision)
        return { as: 'none', what: 'documents' };
      return { as: capabilities.supportsNativePdf ? 'document' : 'pages' };
    case 'audio':
      if (!capabilities.supportsNativeAudio)
        return { as: 'none', what: 'audio' };
      return takesAudioType(origin.protocol, mimeType)
        ? { as: 'audio' }
        : { as: 'none', what: `${mimeType} audio` };
    case 'image':
      if (!capabilities.supportsVision) return { as: 'none', what: 'images' };
      return takesImageType(origin.protocol, mimeType)
        ? { as: 'image' }
        : { as: 'none', what: `${mimeType} images` };
    case null:
      return { as: 'none', what: `${mimeType} files` };
  }
}

/** Whether some wire protocol takes a file of this type as itself: what a
 *  message may attach, decided before its bytes are read. Whether a turn's
 *  binding takes those bytes is asked when the turn is built. */
function someProtocolTakes(mimeType: string): boolean {
  const takenBy = (takes: typeof takesImageType) =>
    TurnProtocolSchema.literals.some((protocol) => takes(protocol, mimeType));
  switch (mediumOf(mimeType)) {
    case 'pdf':
      return true;
    case 'audio':
      return takenBy(takesAudioType);
    case 'image':
      return takenBy(takesImageType);
    case null:
      return false;
  }
}

const notAccepted = (what: string) => `the model does not accept ${what}`;

/**
 * Read one media file into input parts, as {@link mediaRoute} decides. A
 * file the model cannot take is a text part saying so, never silently
 * dropped; a file of no medium at all fails the read.
 */
const partsForFile = Effect.fn('mediaInput.file')(function* (
  location: FileLocation,
  model: MediaModel,
  maxImageDimension: number,
): Effect.fn.Return<
  MediaInputParts,
  MediaReadError,
  FileSystem.FileSystem | ChildProcessSpawner
> {
  const path = location.absolutePath;
  const display = fileLocationDisplayPath(location);
  const mimeType = getMimeType(path);
  const skipped = (what: string): MediaInputParts => ({
    parts: [skippedMediaPart(display, notAccepted(what))],
    kinds: [],
  });
  if (mimeType === null || mediumOf(mimeType) === null) {
    const ext = getExtensionLowercase(path);
    return yield* new MediaConversionFailed({
      message: `Unsupported media file: ${display} (${ext || 'no extension'})`,
    });
  }
  const route = mediaRoute(mimeType, model);
  switch (route.as) {
    case 'none':
      return skipped(route.what);
    // The page count is read only to rasterize, so a PDF the image tool
    // cannot read still reaches a model that takes it natively.
    case 'pages':
      return {
        parts: yield* pdfPageParts(path, display),
        kinds: ['document'],
      };
    case 'document':
    case 'audio':
      return {
        parts: [
          {
            kind: route.as,
            mimeType,
            base64: yield* getBase64EncodedMedia(path, maxImageDimension),
          },
        ],
        kinds: route.as === 'document' ? ['document'] : [],
      };
    case 'image': {
      const base64 = yield* getBase64EncodedMedia(path, maxImageDimension);
      if (!takesImageInput(model.origin.protocol, { mimeType, base64 }))
        return skipped(`this ${mimeType} image`);
      return { parts: [{ kind: 'image', mimeType, base64 }], kinds: ['image'] };
    }
  }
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
  MediaInputParts & {
    readonly images: readonly {
      readonly index: number;
      readonly name: string;
    }[];
  },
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
    (location) =>
      Effect.map(partsForFile(location, bound, maxImageDimension), (file) => ({
        ...file,
        name: getBasename(location.absolutePath),
      })),
    { concurrency: 4 },
  );
  // Only original images get previews. A PDF may insert many image parts.
  const parts: InputPart[] = [];
  const images: { index: number; name: string }[] = [];
  for (const file of loaded) {
    if (file.kinds[0] === 'image')
      images.push({ index: parts.length, name: file.name });
    parts.push(...file.parts);
  }
  return { parts, images, kinds: loaded.flatMap((file) => file.kinds) };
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
    entries: NonNullable<
      Extract<RuntimeCommand, { kind: 'followUp.send' }>['media']
    >,
    roots: Pick<WorkspaceRoots, 'workspace' | 'config'>,
  ): Effect.fn.Return<
    MessageMedia | undefined,
    MediaReadError,
    FileSystem.FileSystem | ChildProcessSpawner
  > {
    if (entries.length === 0) return undefined;
    const maxImageDimension = imageSideLimit(
      roots.config,
      Math.min(
        ...Object.values(IMAGE_LIMITS).map((limits) => limits.maxDimension),
      ),
    );
    const blobs = rowBlobs();
    const media = yield* Effect.forEach(
      entries,
      Effect.fnUntraced(function* (entry) {
        if ('digest' in entry) {
          blobs.link(entry.digest);
          return entry;
        }
        const path = yield* Effect.try({
          try: () => pathToLocationIn(roots.workspace, entry.path).absolutePath,
          catch: (cause) =>
            new MediaConversionFailed({
              message: `${entry.path}: ${ensureError(cause).message}`,
              cause,
            }),
        });
        const mimeType = getMimeType(path);
        if (mimeType === null || !someProtocolTakes(mimeType))
          return yield* new MediaConversionFailed({
            message: `Unsupported media file: ${entry.path}`,
          });
        const base64 = yield* getBase64EncodedMedia(path, maxImageDimension);
        return {
          name: getBasename(path),
          reference: entry.reference,
          mimeType,
          digest: blobs.store(base64),
        };
      }),
      { concurrency: 4 },
    );
    return { media, blobs: blobs.values() };
  },
  Effect.mapError((error) => new Rejected({ reason: error.message })),
);
/**
 * What the bound model is sent for stored bytes (`base64`, held under
 * `digest`), as {@link mediaRoute} decides: the history's part naming them,
 * a PDF's page images, or why none is sent, which the caller names to the
 * model. An upload is no way around a rejection: a file id only ever stands
 * in for bytes the binding already takes.
 */
export const storedMediaParts = Effect.fn('mediaInput.stored')(function* (
  { name, mimeType, digest }: StoredMedia,
  base64: string,
  model: MediaModel,
): Effect.fn.Return<
  | {
      readonly parts: readonly (InputPart | StoredMediaPart)[];
      readonly kind?: MediaAttachmentKind;
    }
  | { readonly notSent: string },
  never,
  FileSystem.FileSystem | ChildProcessSpawner
> {
  const route = mediaRoute(mimeType, model);
  switch (route.as) {
    case 'none':
      return { notSent: notAccepted(route.what) };
    case 'pages': {
      const pages = yield* Effect.result(storedPdfPages(name, base64));
      if (Result.isSuccess(pages))
        return { parts: pages.success, kind: 'document' };
      // The model is told why in its message; the log keeps the cause.
      yield* Effect.logWarning(
        `${name} was not sent as page images: ${pages.failure.message}`,
      ).pipe(
        Effect.annotateLogs({ data: { cause: pages.failure } }),
        withLogChannel('mediaInput'),
      );
      return { notSent: pages.failure.message };
    }
    case 'document':
    case 'audio':
      return {
        parts: [{ kind: route.as, mimeType, digest }],
        ...(route.as === 'document' ? { kind: 'document' } : {}),
      };
    case 'image':
      return takesImageInput(model.origin.protocol, { mimeType, base64 })
        ? { parts: [{ kind: 'image', mimeType, digest }], kind: 'image' }
        : { notSent: notAccepted(`this ${mimeType} image`) };
  }
});

/**
 * The longest side a tool's image is stored at: the many-image limit of
 * every protocol, since a stored result may reach any binding (a model
 * switch, a fork) as one of many images in later requests, and an image
 * over it fails each of them with a 400 no retry fixes.
 */
const TOOL_IMAGE_MAX_SIDE = Math.min(
  ...Object.values(IMAGE_LIMITS).map((limits) => limits.manyImageMaxDimension),
);

/** Whether `bytes` are an image with a side over {@link TOOL_IMAGE_MAX_SIDE}.
 *  Bytes image-size cannot read (an unrecognized format, truncated data)
 *  have no dimensions, so they are not oversized. */
function isOversizedImage(mimeType: string, bytes: Uint8Array): boolean {
  if (mediumOf(mimeType) !== 'image') return false;
  const size = Result.try(() => imageSize(bytes));
  return (
    Result.isSuccess(size) &&
    (size.success.width > TOOL_IMAGE_MAX_SIDE ||
      size.success.height > TOOL_IMAGE_MAX_SIDE)
  );
}

/**
 * A result's attachments as its row stores them: the bytes a tool attached,
 * each stored under its address with the result's row, and one a script
 * relays as its call's row captured it, kept (its stored bytes linked). An
 * image with a side over {@link TOOL_IMAGE_MAX_SIDE} is withheld here,
 * whichever tool attached it, and so is an attachment that carries neither:
 * each is recorded with the reason and nothing is read in its place.
 */
export function captureAttachments(
  attachments: readonly ToolFileAttachment[],
): {
  readonly attachments: ToolResultPayload['attachments'];
  readonly blobs: readonly DraftBlob[];
} {
  const blobs = rowBlobs();
  const captured = attachments.map(
    (attachment): ToolResultPayload['attachments'][number] => {
      const base = {
        path: attachment.path,
        mimeType: attachment.mimeType,
        ...(attachment.description !== undefined
          ? { description: attachment.description }
          : {}),
      };
      const { content } = attachment;
      if (content !== undefined) {
        if (content.kind === 'stored') blobs.link(content.digest);
        return { ...base, content };
      }
      if (
        attachment.bytes !== undefined &&
        !isOversizedImage(attachment.mimeType, attachment.bytes)
      )
        return {
          ...base,
          content: {
            kind: 'stored',
            digest: blobs.store(toBase64(attachment.bytes)),
          },
        };
      return {
        ...base,
        content: {
          kind: 'metadata-only',
          reason:
            attachment.bytes !== undefined
              ? `the image exceeds the ${TOOL_IMAGE_MAX_SIDE}px limit on a side`
              : attachment.description || 'The tool attached no bytes.',
        },
      };
    },
  );
  return { attachments: captured, blobs: blobs.values() };
}
