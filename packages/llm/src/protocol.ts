// Third-party imports
import { Result, Schema, Struct } from 'effect';
import { Base64 } from 'effect/encoding';

/** A whole number that is one or more: a version, a limit, a count that
 *  cannot be zero. */
export const PositiveIntSchema = Schema.Int.check(Schema.isGreaterThan(0));

const PARTS = new Intl.ListFormat('en', { type: 'conjunction' });

/**
 * What keeps `endpoint` from being an origin's endpoint, or null: it must be
 * a URL that carries no userinfo, query string or fragment. The origin is
 * written into durable rows that are never scrubbed, and a URL check alone
 * accepts `user:key@host`, `?api-key=` and `#api-key=` alike. The answer
 * names the scheme, host and path and the parts that are not allowed, never
 * the endpoint itself.
 */
export function endpointViolation(endpoint: string): string | null {
  const invalid = 'the endpoint is not a URL';
  // A URL without these delimiters cannot contain userinfo, a query or a
  // fragment. Only a potential violation needs the parsed fields.
  const query = endpoint.includes('?');
  const fragment = endpoint.includes('#');
  if (!query && !fragment && !endpoint.includes('@'))
    return URL.canParse(endpoint) ? null : invalid;
  const url = URL.parse(endpoint);
  if (url === null) return invalid;
  const violations = [
    url.username !== '' || url.password !== '' ? 'userinfo' : null,
    query ? 'a query string' : null,
    fragment ? 'a fragment' : null,
  ].filter((part) => part !== null);
  return violations.length === 0
    ? null
    : `${url.protocol}//${url.host}${url.pathname} carries ${PARTS.format(violations)}`;
}

const EndpointSchema = Schema.String.check(
  Schema.makeFilter((endpoint) => endpointViolation(endpoint) ?? true),
);
export const BindingSchema = Schema.Struct({
  requestedModel: Schema.NonEmptyString,
  deployment: Schema.Struct({
    endpoint: EndpointSchema,
    credentialScope: Schema.NonEmptyString,
  }),
});
/**
 * Every wire surface the package speaks. Usage is billed per surface, so a
 * usage record's provider is the protocol of the turn that produced it.
 * Callers store it with every turn: add a value, never rename or remove one.
 */
export const TurnProtocolSchema = Schema.Literals([
  'google-interactions',
  'openai-responses',
  'anthropic-messages',
]);

/** Each protocol's API, as its vendor names it. */
export const PROTOCOL_API_NAMES = Object.freeze({
  'google-interactions': 'Gemini Interactions API',
  'openai-responses': 'OpenAI Responses API',
  'anthropic-messages': 'Anthropic Messages API',
} satisfies Record<typeof TurnProtocolSchema.Type, string>);

/** One protocol's limits on an image's longest side, in pixels. */
interface ImageLimits {
  /** The largest side any image may have; a larger one is rejected. */
  readonly maxDimension: number;
  /** The largest side an image may have in a request that carries many. */
  readonly manyImageMaxDimension: number;
}

/**
 * The image size limits each wire protocol is held to. Every
 * protocol has a row, so a new one does not compile without its limits.
 */
export const IMAGE_LIMITS = Object.freeze({
  // A larger image fails the whole request with a 400 that no retry fixes.
  'anthropic-messages': Object.freeze({
    maxDimension: 8000,
    manyImageMaxDimension: 2000,
  }),
  // At the `auto` detail the codec sends, newer models reject an image of
  // more than 30,000 patches of 32 by 32 pixels: 173 patches a side is the
  // largest square within it. No limit is stated for a request with many
  // images, so that number is the Anthropic row's.
  // https://developers.openai.com/api/docs/guides/images-vision
  'openai-responses': Object.freeze({
    maxDimension: 173 * 32,
    manyImageMaxDimension: 2000,
  }),
  // The documentation states no limit in pixels, only that a large image is
  // tiled, so both numbers are the Anthropic row's.
  // https://ai.google.dev/gemini-api/docs/image-understanding
  'google-interactions': Object.freeze({
    maxDimension: 8000,
    manyImageMaxDimension: 2000,
  }),
} satisfies Record<typeof TurnProtocolSchema.Type, ImageLimits>);

/** A part's MIME type as every codec and check reads it: its essence
 *  (`type/subtype`), lowercased. */
export const mediaTypeOf = (mimeType: string): string =>
  mimeType.replace(/;.*/s, '').trim().toLowerCase();

/**
 * The image MIME types Anthropic and Responses take, matched exactly against
 * {@link mediaTypeOf}. The
 * pinned `openai` typings name no input-image formats (only image
 * generation's output formats), so this is the conservative raster set; an
 * exact match also keeps a value carrying data-URL delimiters out of a URL
 * built from it.
 */
export const ImageMimeTypeSchema = Schema.Literals([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

/** What a wire protocol takes as an input image. */
interface ImageInput {
  /** Its MIME types, lowercased. */
  readonly types: readonly string[];
  /** A GIF only as a still image: one frame. */
  readonly stillGif: boolean;
}

/**
 * The images each wire protocol takes as input. Every protocol has a row, so
 * a new one does not compile without its types.
 */
const IMAGE_INPUT: Readonly<
  Record<typeof TurnProtocolSchema.Type, ImageInput>
> = Object.freeze({
  'anthropic-messages': {
    types: ImageMimeTypeSchema.literals,
    stillGif: false,
  },
  'openai-responses': { types: ImageMimeTypeSchema.literals, stillGif: true },
  'google-interactions': {
    // The types the pinned `@google/genai` typings name for image content.
    types: Object.freeze([
      ...ImageMimeTypeSchema.literals,
      'image/heic',
      'image/heif',
      'image/bmp',
      'image/tiff',
    ]),
    stillGif: false,
  },
});

/** What a wire protocol takes as input audio: exactly its MIME types, or
 *  every audio type but those it refuses. Lowercased. */
type AudioInput =
  | { readonly types: readonly string[] }
  | { readonly refused: readonly string[] };

/**
 * The audio each wire protocol takes as input. Every protocol has a row, so
 * a new one does not compile without its types.
 */
const AUDIO_INPUT = Object.freeze({
  // The codec takes no audio part.
  'anthropic-messages': { types: [] },
  'openai-responses': {
    types: ['audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/webm', 'audio/ogg'],
  },
  // Raw audio requires channel and sample-rate metadata the input part
  // does not carry.
  'google-interactions': {
    refused: ['audio/l16', 'audio/alaw', 'audio/mulaw'],
  },
} satisfies Record<typeof TurnProtocolSchema.Type, AudioInput>);

/**
 * Whether `protocol` takes audio of this MIME type as input: what a caller
 * asks before it offers a file as an audio part, and each codec refuses any
 * other audio as `invalid-request` before the request leaves.
 */
export const takesAudioType = (
  protocol: typeof TurnProtocolSchema.Type,
  mimeType: string,
): boolean => {
  const input: AudioInput = AUDIO_INPUT[protocol];
  const type = mediaTypeOf(mimeType);
  return 'types' in input
    ? input.types.includes(type)
    : type.startsWith('audio/') && !input.refused.includes(type);
};

/**
 * Whether each wire protocol carries audio a tool attached to its result.
 * Every protocol has a row, so a new one does not compile without it.
 */
const TOOL_RESULT_AUDIO = Object.freeze({
  // The codec takes no audio part anywhere.
  'anthropic-messages': false,
  // A function result's content is text, images and files; audio is a user
  // message's part.
  'openai-responses': false,
  // The codec sends it in the user step that follows the results.
  'google-interactions': true,
} satisfies Record<typeof TurnProtocolSchema.Type, boolean>);

/**
 * Whether `protocol` carries audio in a tool's result: what a caller asks
 * before it offers a tool's audio attachment as a part. Each codec refuses
 * one it cannot carry as `invalid-request` before the request leaves.
 */
export const takesToolResultAudio = (
  protocol: typeof TurnProtocolSchema.Type,
): boolean => TOOL_RESULT_AUDIO[protocol];

/**
 * How many image frames a GIF holds, by walking its blocks, or `null` when
 * the bytes are not a well-formed GIF. Only the structure is read: the
 * header, the optional colour tables, then extension and image blocks and
 * their data sub-blocks up to the trailer.
 */
function gifFrameCount(bytes: Uint8Array): number | null {
  const header = String.fromCharCode(...bytes.subarray(0, 6));
  const screenFlags = bytes.at(10);
  const gif = header === 'GIF87a' || header === 'GIF89a';
  if (bytes.length < 13 || screenFlags === undefined || !gif) return null;
  const tableSize = (flags: number): number =>
    flags & 0x80 ? 3 * 2 ** ((flags & 0x07) + 1) : 0;
  let offset = 13 + tableSize(screenFlags);
  const skipSubBlocks = (): boolean => {
    for (;;) {
      const size = bytes.at(offset);
      if (size === undefined) return false;
      offset += 1;
      if (size === 0) return true;
      offset += size;
    }
  };
  let frames = 0;
  for (;;) {
    const block = bytes.at(offset);
    if (block === undefined) return null;
    if (block === 0x3b) return frames;
    if (block === 0x21) {
      offset += 2;
      if (!skipSubBlocks()) return null;
    } else if (block === 0x2c) {
      const imageFlags = bytes.at(offset + 9);
      if (imageFlags === undefined) return null;
      frames += 1;
      offset += 10 + tableSize(imageFlags) + 1;
      if (!skipSubBlocks()) return null;
    } else {
      return null;
    }
  }
}

/**
 * Whether `protocol` takes images of this MIME type at all: what a caller
 * asks before it has the bytes, to decide whether to read or keep a file as
 * an image. The bytes still decide ({@link takesImageInput}).
 */
export const takesImageType = (
  protocol: typeof TurnProtocolSchema.Type,
  mimeType: string,
): boolean => IMAGE_INPUT[protocol].types.includes(mediaTypeOf(mimeType));

/**
 * Whether `protocol` takes `image` as input: its MIME type, and on a
 * protocol that takes a GIF only still, a GIF of one frame. A caller asks
 * before it offers the bytes as an image part, and each codec refuses any
 * other image as `invalid-request` before the request leaves.
 */
export const takesImageInput = (
  protocol: typeof TurnProtocolSchema.Type,
  image: { readonly mimeType: string; readonly base64: string },
): boolean =>
  takesImageType(protocol, image.mimeType) &&
  (!IMAGE_INPUT[protocol].stillGif ||
    mediaTypeOf(image.mimeType) !== 'image/gif' ||
    Result.match(Base64.decode(image.base64), {
      onFailure: () => false,
      onSuccess: (bytes) => gifFrameCount(bytes) === 1,
    }));

/** Selected binding, distinct from an optional returned model version. */
export const ModelOriginSchema = BindingSchema.mapFields(
  Struct.assign({
    protocol: TurnProtocolSchema,
    /**
     * What the provider-specific state a turn stores means (reasoning
     * signatures, encrypted reasoning, provider evidence). It changes only
     * when a codec would read that stored state differently; adding a field
     * or changing how a request is built keeps it. A stored turn of another
     * version decodes, and is not the same origin (`sameModelOrigin`), so it
     * is sent as plain content without its reasoning and evidence, as after
     * a model switch. This build writes the version `originOf` stamps. A
     * change to the stored shape of that state, one an older build could
     * not decode, bumps the store's row version instead.
     */
    codecVersion: PositiveIntSchema,
  }),
);
/** The binding a turn was requested on: model, deployment and protocol. */
export type ModelOrigin = typeof ModelOriginSchema.Type;

/** The origin a wire model stamps on its turns: the one place `codecVersion` is written. */
export const originOf = <P extends ModelOrigin['protocol']>(
  config: Pick<ModelOrigin, 'requestedModel' | 'deployment'> & {
    readonly protocol: P;
  },
) =>
  Object.freeze({
    protocol: config.protocol,
    requestedModel: config.requestedModel,
    deployment: Object.freeze({ ...config.deployment }),
    codecVersion: 1 as const,
  });

/** Compares the complete non-secret binding, not runtime lineage. A `null`
 *  left side (content no model produced) matches no binding. */
export function sameModelOrigin(
  left: ModelOrigin | null,
  right: ModelOrigin,
): boolean {
  if (
    left === null ||
    left.protocol !== right.protocol ||
    left.codecVersion !== right.codecVersion ||
    left.requestedModel !== right.requestedModel
  ) {
    return false;
  }
  return (
    left.deployment.endpoint === right.deployment.endpoint &&
    left.deployment.credentialScope === right.deployment.credentialScope
  );
}

function hasSupportedJsonKeys(
  value: unknown,
  parents = new Set<object>(),
): boolean {
  if (value === null || typeof value !== 'object') return true;
  if (parents.has(value) || Object.hasOwn(value, '__proto__')) return false;
  parents.add(value);
  const valid = Object.values(value).every((nested: unknown) =>
    hasSupportedJsonKeys(nested, parents),
  );
  parents.delete(value);
  return valid;
}

/** Materialized JSON: a string-keyed object of JSON values. */
export const JsonObjectSchema = Schema.Unknown.check(
  Schema.makeFilter((value) => hasSupportedJsonKeys(value), {
    message:
      'JSON cannot contain cycles or __proto__ keys, which this codec cannot preserve.',
  }),
).pipe(Schema.decodeTo(Schema.JsonObject));

/** A non-negative integer: a token or item count. */
export const CountSchema = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));

/** A turn's token counts as reported; an unknown count stays null. Only what
 *  no neutral count holds is `providerUsage`: an xAI receipt's cost,
 *  Anthropic's uncached input count and 5m/1h split of its cache writes, and
 *  OpenAI's 30m/12h split of its cache writes. */
export const TurnUsageSchema = Schema.Struct({
  inputTokens: Schema.NullOr(CountSchema),
  /** Every token the model wrote, `reasoningTokens` included, whether or not
   *  the provider's own output count includes them. */
  outputTokens: Schema.NullOr(CountSchema),
  totalTokens: Schema.NullOr(CountSchema),
  /** Prompt tokens read from the provider's cache. */
  cachedInputTokens: Schema.NullOr(CountSchema),
  /** Prompt tokens written to the provider's cache (Anthropic, OpenAI). */
  cacheWriteTokens: Schema.NullOr(CountSchema),
  /** The part of `outputTokens` the model reasoned with. */
  reasoningTokens: Schema.NullOr(CountSchema),
  /** Prompt tokens a provider-run tool added (Google). */
  toolUsePromptTokens: Schema.NullOr(CountSchema),
  providerUsage: Schema.optional(
    Schema.Union([
      Schema.Struct({
        kind: Schema.Literal('xai'),
        costInUsdTicks: Schema.NullOr(CountSchema),
      }),
      Schema.Struct({
        kind: Schema.Literal('anthropic'),
        uncachedInputTokens: Schema.NullOr(CountSchema),
        cacheCreation5mTokens: Schema.NullOr(CountSchema),
        cacheCreation1hTokens: Schema.NullOr(CountSchema),
      }),
      Schema.Struct({
        kind: Schema.Literal('openai'),
        cacheWrite30mTokens: CountSchema,
        cacheWrite12hTokens: CountSchema,
      }),
    ]),
  ),
});
/** {@link TurnUsageSchema}'s value. */
export type TurnUsage = typeof TurnUsageSchema.Type;
