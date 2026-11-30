// Third-party imports
import { Schema, Struct } from 'effect';

/** A whole number that is one or more: a version, a limit, a count that
 *  cannot be zero. */
export const PositiveIntSchema = Schema.Int.check(Schema.isGreaterThan(0));

/**
 * Scheme, host and path only. The origin is written into durable rows that
 * are never scrubbed, and a URL check alone accepts `user:key@host`,
 * `?api-key=` and `#api-key=` alike.
 */
const EndpointSchema = Schema.String.check(
  Schema.makeFilter(
    (endpoint) => {
      const url = URL.parse(endpoint);
      if (url === null) return 'Expected a URL';
      return (
        url.username === '' && url.password === '' && !/[?#]/.test(endpoint)
      );
    },
    { message: 'Endpoints carry no userinfo, query string or fragment.' },
  ),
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
 * The image size limits each wire protocol states, by protocol. Every
 * protocol has a row, so a new one does not compile without its limits.
 */
export const IMAGE_LIMITS = Object.freeze({
  // A larger image fails the whole request with a 400 that no retry fixes.
  'anthropic-messages': Object.freeze({
    maxDimension: 8000,
    manyImageMaxDimension: 2000,
  }),
  // Carried over from the harness constants, not established for this
  // protocol: both numbers are the Anthropic row's.
  'openai-responses': Object.freeze({
    maxDimension: 8000,
    manyImageMaxDimension: 2000,
  }),
  // Carried over from the harness constants, not established for this
  // protocol: both numbers are the Anthropic row's.
  'google-interactions': Object.freeze({
    maxDimension: 8000,
    manyImageMaxDimension: 2000,
  }),
} satisfies Record<typeof TurnProtocolSchema.Type, ImageLimits>);

/**
 * The image MIME types Anthropic and Responses take, matched exactly. The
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

/**
 * The image MIME types each wire protocol takes as input. Every protocol has
 * a row, so a new one does not compile without its types.
 */
const INPUT_IMAGE_MIME_TYPES: Readonly<
  Record<typeof TurnProtocolSchema.Type, readonly string[]>
> = Object.freeze({
  'anthropic-messages': ImageMimeTypeSchema.literals,
  'openai-responses': ImageMimeTypeSchema.literals,
  // The types the pinned `@google/genai` typings name for image content.
  'google-interactions': Object.freeze([
    ...ImageMimeTypeSchema.literals,
    'image/heic',
    'image/heif',
    'image/bmp',
    'image/tiff',
  ]),
});

/**
 * Whether `protocol` takes an image of this MIME type as input. A caller
 * asks before it offers a file as an image part: any other type fails the
 * turn as `invalid-request`.
 */
export const takesImageInput = (
  protocol: typeof TurnProtocolSchema.Type,
  mimeType: string,
): boolean => INPUT_IMAGE_MIME_TYPES[protocol].includes(mimeType.toLowerCase());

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
    deployment: config.deployment,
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
  const valid = Object.values(value).every((nested) =>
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
  outputTokens: Schema.NullOr(CountSchema),
  totalTokens: Schema.NullOr(CountSchema),
  /** Prompt tokens read from the provider's cache. */
  cachedInputTokens: Schema.NullOr(CountSchema),
  /** Prompt tokens written to the provider's cache (Anthropic, OpenAI). */
  cacheWriteTokens: Schema.NullOr(CountSchema),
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
