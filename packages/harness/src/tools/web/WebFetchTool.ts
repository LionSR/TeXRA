// Node imports
import { lookup } from 'node:dns';

// Third-party imports
import { Duration, Effect, Result, Schema, Stream } from 'effect';
import { FetchHttpClient, HttpClient, type HttpClientError } from 'effect/http';
import ipaddr from 'ipaddr.js';
import { parseMIMEType } from 'undici';

// Local imports - core
import {
  proxyAgent,
  undiciFetchThrough,
} from '@platform/defaults/longRunningModelTransport';
import { ToolError } from '@shared/schemas';
import {
  retryTransientFetch,
  scopedClient,
  toFetchToolError,
} from '@tools/timeouts';
import { defineTool } from '@tools/core/definition';
import { executed } from '@tools/core/result';
import { toErrorMessage } from '@utils/errors/errorMessage';
import { createHtmlToMarkdown } from '@tools/web/htmlToMarkdown';
import { formatBytes } from '@utils/text/stringUtils';
import type { LookupFunction } from 'node:net';

const WEB_FETCH_TIMEOUT_MS = 30_000; // 30 s
const WEB_FETCH_RETRIES = 2;
const MAX_CONTENT_BYTES = 10 * 1024 * 1024;
const MAX_REDIRECTS = 5;

const WebFetchInputSchema = Schema.Struct({
  url: Schema.String.check(
    Schema.makeFilter((value) => URL.canParse(value), {
      message: 'Provide a valid absolute URL to fetch.',
    }),
    // The parsed scheme, as a redirect's is read: `HTTPS://` is HTTPS.
    Schema.makeFilter(
      (value) => ['http:', 'https:'].includes(URL.parse(value)?.protocol ?? ''),
      { message: 'URL must use HTTP or HTTPS protocol' },
    ),
  ).annotate({
    description:
      'Absolute public HTTP or HTTPS URL to fetch. Localhost and private network addresses are blocked.',
  }),
});

type WebFetchInput = typeof WebFetchInputSchema.Type;

const PRIVATE_ADDRESS_REFUSAL =
  'Cannot fetch localhost or private network addresses. Provide a public URL instead.';

/**
 * Default-deny, not a denylist: `ipaddr.js` classifies every address into a
 * named range (`private`, `loopback`, `carrierGradeNat`, `reserved`, …) with
 * `unicast` as the single fallback for none-of-the-above. Blocking everything
 * but `unicast` avoids the incomplete-range-list bypasses that hit hand-rolled
 * checks and even the `ip`/`private-ip` packages (e.g. missing the CGNAT
 * range, or an IPv4-mapped IPv6 literal like `::ffff:127.0.0.1` slipping past
 * an IPv6-only prefix check) — `ipaddr.process` normalizes that mapped form to
 * plain IPv4 before classification, so it is covered too. The NAT64 (DNS64
 * synthesizes `64:ff9b::/96` for an IPv4-only host) and 6to4 ranges carry an
 * IPv4 address, which is what decides them.
 */
function isRestrictedIp(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  const ip = ipaddr.process(address);
  const range = ip.range();
  if (ip instanceof ipaddr.IPv6 && (range === 'rfc6052' || range === '6to4')) {
    const { parts } = ip;
    const [high, low] =
      range === 'rfc6052' ? [parts[6], parts[7]] : [parts[1], parts[2]];
    return isRestrictedIp(
      [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.'),
    );
  }
  return range !== 'unicast';
}

/**
 * The resolver a connection uses: every address a name resolves to must be
 * public, so one private record among several fails the connection. The check
 * and the connect share one answer, so a name that answers differently a
 * moment later (DNS rebinding) cannot reach a private address, and every
 * redirect hop is covered. `net` does not resolve an IP literal, so
 * {@link assertPublicLiteral} covers that form.
 */
const publicOnlyLookup: LookupFunction = (hostname, options, callback) =>
  lookup(hostname, options, (error, address, family) => {
    if (error) {
      callback(error, address, family);
      return;
    }
    const resolved = [address]
      .flat()
      .map((entry) => (typeof entry === 'string' ? entry : entry.address));
    callback(
      resolved.some(isRestrictedIp)
        ? new ToolError(PRIVATE_ADDRESS_REFUSAL)
        : null,
      address,
      family,
    );
  });

/**
 * undici's own `fetch` through the `web` agent under the work's proxy policy
 * ({@link proxyAgent}); the global `fetch` is the runtime's bundled undici,
 * which rejects a dispatcher built by this package's undici. Every direct
 * connection resolves through {@link publicOnlyLookup}: with no proxy
 * configured, for a host `NO_PROXY` exempts, and for a scheme no `*_PROXY`
 * variable covers. A proxied request connects to the proxy, whose connector
 * ignores this `lookup`, so there the proxy resolves the name and only
 * {@link assertPublicLiteral} applies.
 */
const publicFetch = Effect.map(
  proxyAgent('web', { connect: { lookup: publicOnlyLookup } }),
  (agent): typeof fetch =>
    (input, init) =>
      undiciFetchThrough(agent, input, init),
);

/** Refuse an IP-literal host, the one form {@link publicOnlyLookup} never sees. */
function assertPublicLiteral(url: URL) {
  // `URL#hostname` brackets an IPv6 literal, which `ipaddr.isValid` rejects.
  return isRestrictedIp(url.hostname.replaceAll(/^\[|\]$/g, ''))
    ? Effect.fail(new ToolError(PRIVATE_ADDRESS_REFUSAL))
    : Effect.void;
}

/**
 * The resolver's rejection, which reaches the request as the cause of the cause
 * of a transport failure, as a permanent `ToolError` instead of a transient
 * failure the retry would repeat.
 */
function resolverRejectionOf(
  error: HttpClientError.HttpClientError,
): HttpClientError.HttpClientError | ToolError {
  const { reason } = error;
  return reason._tag === 'TransportError' &&
    reason.cause instanceof Error &&
    reason.cause.cause instanceof ToolError
    ? reason.cause.cause
    : error;
}

/**
 * GET `start`, following redirects by hand so every hop's host is checked
 * ({@link publicOnlyLookup}, {@link assertPublicLiteral}): the fetch runs with
 * `redirect: 'manual'`, and a redirect to a private address is the same
 * rejection as asking for it.
 */
const getPublic = Effect.fn('WebFetchTool.getPublic')(function* (
  start: string,
) {
  const client = HttpClient.filterStatus(
    yield* scopedClient,
    (status) => status >= 200 && status < 400,
  );
  const fetchPublic = yield* publicFetch;
  let target = new URL(start);
  for (let redirects = 0; ; redirects++) {
    yield* assertPublicLiteral(target);
    const response = yield* client.get(target).pipe(
      Effect.provideService(FetchHttpClient.Fetch, fetchPublic),
      Effect.provideService(FetchHttpClient.RequestInit, {
        redirect: 'manual',
      }),
      Effect.mapError(resolverRejectionOf),
    );
    if (response.status < 300) return response;
    const { location } = response.headers;
    if (!location || redirects >= MAX_REDIRECTS) {
      return yield* new ToolError(
        location
          ? `Too many redirects (more than ${MAX_REDIRECTS}).`
          : `HTTP ${response.status} redirect without a Location header.`,
      );
    }
    target = new URL(location, target);
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      return yield* new ToolError(
        `Redirect to a non-HTTP URL: ${target.protocol}`,
      );
    }
  }
});

/** Fetch `url` with transient retries, as text plus its media type. */
const fetchPage = Effect.fn('WebFetchTool.fetchPage')((url: string) =>
  retryTransientFetch(
    Effect.gen(function* () {
      // One attempt owns headers and body together: the request scope stays
      // open through the body read.
      const response = yield* getPublic(url);

      const lengthHeader = response.headers['content-length'];
      if (lengthHeader && Number(lengthHeader) > MAX_CONTENT_BYTES) {
        // Permanent: not retried.
        return yield* new ToolError(
          `Failed to fetch ${url}: Response too large (${formatBytes(Number(lengthHeader))}); the maximum is ${formatBytes(MAX_CONTENT_BYTES)}.`,
        );
      }

      // The header as the Fetch standard reads it: the type lower-cased and
      // without its parameters, the charset unquoted. Absent or malformed
      // is no type.
      const parsed = parseMIMEType(response.headers['content-type'] ?? '');
      const mediaType = parsed === 'failure' ? null : parsed.essence;
      const charset =
        parsed === 'failure' ? undefined : parsed.parameters.get('charset');
      // A label TextDecoder does not know decodes as UTF-8, as an absent
      // one does, and the result says so: the text may read garbled.
      const supported =
        !charset ||
        Result.isSuccess(Result.try(() => new TextDecoder(charset)));
      let total = 0;
      // Decoded as it streams, its incomplete trailing code units flushed as
      // replacement characters at the end.
      const rawBody = yield* response.stream.pipe(
        // A response without a body reads as empty text.
        Stream.catchReason(
          'HttpClientError',
          'EmptyBodyError',
          () => Stream.empty,
        ),
        // Count received bytes even when Content-Length is absent or wrong.
        Stream.tap((chunk) => {
          total += chunk.byteLength;
          return total > MAX_CONTENT_BYTES
            ? Effect.fail(
                new ToolError(
                  `Failed to fetch ${url}: Response too large (over the ${formatBytes(MAX_CONTENT_BYTES)} maximum).`,
                ),
              )
            : Effect.void;
        }),
        Stream.decodeText({
          encoding: supported ? charset || 'utf-8' : 'utf-8',
        }),
        Stream.mkString,
      );
      return {
        rawBody,
        mediaType,
        unsupportedCharset: supported ? null : (charset ?? null),
      };
    }),
    {
      retries: WEB_FETCH_RETRIES,
      minTimeout: 500,
      timeoutMs: WEB_FETCH_TIMEOUT_MS,
    },
  ).pipe(
    Effect.mapError((error) =>
      error instanceof ToolError
        ? error
        : toFetchToolError(error, {
            timeout:
              `Request to ${url} timed out after ${Duration.format(Duration.millis(WEB_FETCH_TIMEOUT_MS))}. ` +
              `The remote server did not respond in time. Retry the request, or try a different URL.`,
            http: (status) => `HTTP ${status}: Failed to fetch ${url}`,
            network: (message) => `Network error fetching ${url}: ${message}`,
            fallback: (message) => `Failed to fetch ${url}: ${message}`,
          }),
    ),
  ),
);

const turndown = createHtmlToMarkdown();

const fetchAsMarkdown = Effect.fn('WebFetchTool.execute')(function* ({
  url,
}: WebFetchInput) {
  const { rawBody, mediaType, unsupportedCharset } = yield* fetchPage(url);

  // A PDF, an image or an archive decodes to text of a kind, and its NUL
  // characters are what tell it from a page: text holds none.
  if (rawBody.includes('\0')) {
    return yield* new ToolError(
      `${url} is not text (${mediaType ?? 'no content type'}): web_fetch reads pages and text files only.`,
    );
  }

  // HTML or XML by its type, compared whole: a substring test reads an
  // Office document (`…openxmlformats…`) as XML. An untyped body is guessed
  // from its first character.
  const isMarkupContent =
    mediaType === null
      ? rawBody.trim().startsWith('<')
      : mediaType === 'text/html' || /[/+]xml$/.test(mediaType);

  const markdown = isMarkupContent
    ? yield* Effect.try({
        try: () => turndown.turndown(rawBody),
        catch: (error) =>
          new ToolError(
            `Failed to convert HTML to Markdown: ${toErrorMessage(error)}`,
          ),
      })
    : rawBody;

  const cleaned = markdown.trim();
  const sections = [
    ...(unsupportedCharset === null
      ? []
      : [
          `Note: the page declares the charset "${unsupportedCharset}", which is not supported; it was decoded as UTF-8 and may read garbled.`,
        ]),
    cleaned.length > 0
      ? cleaned
      : 'No readable content was extracted from the provided URL.',
  ];

  return executed(sections.join('\n\n'), `Fetched: ${url}`);
});

export const WebFetchTool = defineTool({
  name: 'web_fetch',
  replay: 'safe',
  lane: 'parallel',
  description:
    'Fetch a public HTTP or HTTPS web page or text file and return clean text. HTML is converted to Markdown locally. Non-text responses are rejected.',
  schema: WebFetchInputSchema,
  // The owning agent run's cancellation enters here as interruption —
  // without it, a cancelled run would wait out fetches (and their retries)
  // that only observe the internal timeout.
  execute: fetchAsMarkdown,
});
