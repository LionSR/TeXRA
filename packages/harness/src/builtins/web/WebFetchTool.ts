// Node imports
import { lookup } from 'node:dns';

// Third-party imports
import { Duration, Effect, Result, Schema, Stream } from 'effect';
import { FetchHttpClient, HttpClient, type HttpClientError } from 'effect/http';
import sniffEncoding from 'html-encoding-sniffer';
import ipaddr from 'ipaddr.js';
import { parseMIMEType } from 'undici/index.js';

// Local imports - core
import {
  proxyAgent,
  undiciFetchThrough,
} from '@platform/defaults/longRunningModelTransport';
import { asToolError, ToolError } from '@shared/schemas';
import {
  retryTransientFetch,
  scopedClient,
  toFetchToolError,
} from '@tools/timeouts';
import { defineTool } from '@tools/core/definition';
import { executed } from '@tools/core/result';
import { htmlToMarkdown } from '@builtins/web/htmlToMarkdown';
import { formatBytes } from '@utils/text/stringUtils';
import type { LookupFunction } from 'node:net';

const WEB_FETCH_TIMEOUT = Duration.seconds(30);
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

const PRIVATE_ADDRESS_REJECTION =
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
    const bytes = ip.toByteArray();
    const embedded = range === 'rfc6052' ? bytes.slice(12) : bytes.slice(2, 6);
    return isRestrictedIp(embedded.join('.'));
  }
  return range !== 'unicast';
}

/**
 * The resolver a connection uses: every address a name resolves to must be
 * public, so one private record among several fails the connection. The check
 * and the connect share one answer, so a name that answers differently a
 * moment later (DNS rebinding) cannot reach a private address, and every
 * redirect hop is covered. `net` does not resolve an IP literal, so
 * {@link assertPublicHost} covers that form.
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
        ? new ToolError(PRIVATE_ADDRESS_REJECTION)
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
 * {@link assertPublicHost} applies.
 */
const publicFetch = Effect.map(
  proxyAgent('web', { connect: { lookup: publicOnlyLookup } }),
  (agent): typeof fetch =>
    (input, init) =>
      undiciFetchThrough(agent, input, init),
);

/**
 * Refuse a host that is private as it is written: an IP literal, which
 * {@link publicOnlyLookup} never sees, and `localhost` or a name under it,
 * which a proxy on this machine would resolve to this machine.
 */
function assertPublicHost({ hostname }: URL) {
  // `URL#hostname` brackets an IPv6 literal, which `ipaddr.isValid` rejects.
  return isRestrictedIp(hostname.replaceAll(/^\[|\]$/g, '')) ||
    /(^|\.)localhost\.?$/.test(hostname)
    ? Effect.fail(new ToolError(PRIVATE_ADDRESS_REJECTION))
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
 * ({@link publicOnlyLookup}, {@link assertPublicHost}): the fetch runs with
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
    yield* assertPublicHost(target);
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
    const next = URL.parse(location, target);
    if (next?.protocol !== 'http:' && next?.protocol !== 'https:') {
      return yield* new ToolError(
        next === null
          ? `Redirect to an invalid URL: ${location}`
          : `Redirect to a non-HTTP URL: ${next.protocol}`,
      );
    }
    target = next;
  }
});

/** HTML or XML by its type, compared whole: a substring test reads an Office
 *  document (`…openxmlformats…`) as XML. */
const isMarkup = (mediaType: string): boolean =>
  mediaType === 'text/html' || /[/+]xml$/.test(mediaType);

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
      let total = 0;
      const chunks = yield* response.stream.pipe(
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
        Stream.runCollect,
      );
      const body = Buffer.concat(chunks);
      // Markup, and a body of no stated type, may name its own encoding; any
      // other text is read by the header alone.
      const declared =
        mediaType === null || isMarkup(mediaType)
          ? sniffEncoding(body, {
              xml: mediaType !== null && mediaType !== 'text/html',
              transportLayerEncodingLabel: charset,
              // The header's label again, so one no decoder knows is reported.
              defaultEncoding: charset || 'UTF-8',
            })
          : charset || 'UTF-8';
      // A label TextDecoder does not know decodes as UTF-8, and the result
      // says so: the text may read garbled.
      const decoder = Result.try(() => new TextDecoder(declared));
      const rawBody = Result.getOrElse(decoder, () => new TextDecoder()).decode(
        body,
      );
      return {
        rawBody,
        mediaType,
        unsupportedCharset: Result.isSuccess(decoder) ? null : declared,
      };
    }),
    {
      minTimeout: 500,
      timeout: WEB_FETCH_TIMEOUT,
    },
  ).pipe(
    Effect.mapError((error) =>
      toFetchToolError(error, {
        timeout:
          `Request to ${url} timed out after ${Duration.format(WEB_FETCH_TIMEOUT)}. ` +
          `The remote server did not respond in time. Retry the request, or try a different URL.`,
        http: (status) => `HTTP ${status}: Failed to fetch ${url}`,
        network: (message) => `Network error fetching ${url}: ${message}`,
        fallback: (message) => `Failed to fetch ${url}: ${message}`,
      }),
    ),
  ),
);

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

  // An untyped body is guessed from its first character.
  const isMarkupContent =
    mediaType === null ? rawBody.trim().startsWith('<') : isMarkup(mediaType);

  const markdown = isMarkupContent
    ? yield* htmlToMarkdown(rawBody).pipe(Effect.mapError(asToolError))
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
  lane: 'parallel',
  description:
    'Fetch a public HTTP or HTTPS web page or text file and return clean text. HTML is converted to Markdown locally. Non-text responses are rejected.',
  schema: WebFetchInputSchema,
  // The owning agent run's cancellation enters here as interruption —
  // without it, a cancelled run would wait out fetches (and their retries)
  // that only observe the internal timeout.
  execute: fetchAsMarkdown,
});
