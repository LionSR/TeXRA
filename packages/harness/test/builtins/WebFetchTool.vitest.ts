// Node imports
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';

import { layer } from '@effect/vitest';
import { Effect } from 'effect';
import { afterAll, beforeAll, expect, vi } from 'vitest';

import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import { SessionGraph } from '@test/support/testKernel';
import { WebFetchTool } from '@builtins/web/WebFetchTool';
import { ProjectEnvironment } from '@utils/system/nodeWorkspace';

// Clear what the shell may export; a test that wants a proxy stubs its own.
const PROXY_ENV = [
  'http_proxy',
  'HTTP_PROXY',
  'https_proxy',
  'HTTPS_PROXY',
  'no_proxy',
  'NO_PROXY',
];
function clearProxyEnv() {
  for (const name of PROXY_ENV) vi.stubEnv(name, undefined);
}

/**
 * A local HTTP proxy that answers every request itself with `answer`; its
 * URL. undici sends a plain http:// URL to an HTTP proxy in absolute form
 * (`GET http://host/`), so no request leaves this machine.
 */
const servingProxy = Effect.fnUntraced(function* (answer: RequestListener) {
  const proxy = createServer(answer);
  yield* Effect.acquireRelease(
    Effect.callback<void>((resume) => {
      proxy.listen(0, '127.0.0.1', () => resume(Effect.void));
    }),
    () => Effect.sync(() => proxy.close()),
  );
  // cast: a server listening on a TCP port has an address record.
  const { port } = proxy.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
});

layer(SessionGraph.hosted)('WebFetchTool', (it) => {
  beforeAll(clearProxyEnv);
  afterAll(() => vi.unstubAllEnvs());

  it.effect.each([
    // Loopback and RFC 1918 private ranges.
    { url: 'http://127.0.0.1/', name: 'IPv4 loopback' },
    { url: 'http://[::1]/', name: 'bracketed IPv6 loopback' },
    { url: 'http://10.0.0.1/', name: 'RFC 1918 private range' },
    // Carrier-grade NAT (RFC 6598).
    { url: 'http://100.64.0.1/', name: 'carrier-grade NAT range' },
    // IPv4-mapped IPv6 loopback, in the bracketed form a URL produces.
    {
      url: 'http://[::ffff:127.0.0.1]/',
      name: 'bracketed IPv4-mapped IPv6 loopback',
    },
    // DNS64/NAT64 wraps an IPv4 address; the wrapped address decides.
    { url: 'http://[64:ff9b::7f00:1]/', name: 'NAT64-wrapped IPv4 loopback' },
    { url: 'http://localhost/', name: 'the localhost hostname' },
  ])('rejects a fetch to $name', ({ url }) =>
    Effect.gen(function* () {
      const error = yield* WebFetchTool.call({ url }).pipe(
        Effect.flip,
        Effect.provide(nativeToolTestLayer()),
      );

      expect(error.message).toMatch(/cannot fetch/i);
    }),
  );

  it.effect('rejects a redirect from a public host to a private address', () =>
    Effect.gen(function* () {
      const requested: (string | undefined)[] = [];
      const HTTP_PROXY = yield* servingProxy((request, response) => {
        requested.push(request.url);
        // The metadata address a cloud instance serves credentials from.
        response
          .writeHead(302, {
            Location: 'http://169.254.169.254/latest/meta-data/',
          })
          .end();
      });

      const error = yield* WebFetchTool.call({
        url: 'http://93.184.216.34/',
      }).pipe(
        Effect.flip,
        Effect.provideService(ProjectEnvironment, { HTTP_PROXY }),
        Effect.provide(nativeToolTestLayer()),
      );

      expect(error.message).toMatch(/cannot fetch/i);
      expect(requested).toEqual(['http://93.184.216.34/']);
    }),
  );

  // With only HTTPS_PROXY set, an http:// URL connects directly; the guard
  // must hold on that path too.
  it.effect('rejects localhost over a direct path while a proxy is set', () =>
    Effect.gen(function* () {
      vi.stubEnv('HTTPS_PROXY', 'http://192.0.2.1:3128');

      const error = yield* WebFetchTool.call({
        url: 'http://localhost/',
      }).pipe(Effect.flip, Effect.provide(nativeToolTestLayer()));

      expect(error.message).toMatch(/cannot fetch/i);
    }).pipe(Effect.ensuring(Effect.sync(clearProxyEnv))),
  );

  // A project's `.env` proxy carries its `web_fetch` traffic as it carries
  // its model traffic, and so does one the process's environment gains after
  // its first request, as the service's does from the login shell.
  it.effect.each([
    { from: 'a project .env names', project: true },
    { from: 'the environment gained after the first fetch', project: false },
  ])('fetches through the proxy $from', ({ project }) =>
    Effect.gen(function* () {
      const HTTP_PROXY = yield* servingProxy((_request, response) => {
        response.setHeader('content-type', 'text/plain');
        response.end('served by the proxy');
      });
      if (!project) vi.stubEnv('HTTP_PROXY', HTTP_PROXY);

      const result = yield* WebFetchTool.call({
        url: 'http://93.184.216.34/',
      }).pipe(
        Effect.provideService(
          ProjectEnvironment,
          project ? { HTTP_PROXY } : {},
        ),
        Effect.provide(nativeToolTestLayer()),
      );

      expect(JSON.stringify(result)).toContain('served by the proxy');
    }).pipe(Effect.ensuring(Effect.sync(clearProxyEnv))),
  );

  /** What `web_fetch` returns for a page served as `body`. */
  const fetched = (contentType: string, body: string | Buffer) =>
    Effect.gen(function* () {
      const HTTP_PROXY = yield* servingProxy((_request, response) => {
        response.setHeader('content-type', contentType);
        response.end(body);
      });
      const result = yield* WebFetchTool.call({
        url: 'http://93.184.216.34/',
      }).pipe(
        Effect.provideService(ProjectEnvironment, { HTTP_PROXY }),
        Effect.provide(nativeToolTestLayer()),
      );
      return JSON.stringify(result);
    });

  it.effect('decodes a page by the charset only its markup names', () =>
    Effect.gen(function* () {
      const page = '<meta charset="iso-8859-1"><p>Schrödinger</p>';
      expect(
        yield* fetched('text/html', Buffer.from(page, 'latin1')),
      ).toContain('Schrödinger');
    }),
  );

  // Pages carry empty tables for a script to fill, and a cell may claim any
  // span: neither may cost the rest of the page.
  it.effect('keeps a page with an empty table and an endless cell', () =>
    Effect.gen(function* () {
      const result = yield* fetched(
        'text/html',
        '<table></table><table><tr><td>|psi|</td><td>1</td></tr>' +
          '<tr><td colspan="Infinity">total</td></tr></table><p>after</p>',
      );
      expect(result).toContain('| total |');
      expect(result).toContain('after');
    }),
  );

  // KaTeX and Wikipedia write a formula several times over, and a page with
  // bare MathML writes its fractions and powers only as structure.
  it.effect('reads each formula once, as TeX', () =>
    Effect.gen(function* () {
      const annotated =
        '<math><semantics><msup><mi>α</mi><mn>2</mn></msup>' +
        '<annotation encoding="application/x-tex">\\alpha^{2}</annotation></semantics></math>';
      const page =
        `<p>K <span class="katex"><span class="katex-mathml">${annotated}</span>` +
        '<span class="katex-html" aria-hidden="true">α2</span></span> end</p>' +
        `<p>W <span><span>${annotated}</span><img src="a.svg" alt="\\alpha^{2}"` +
        ' class="mwe-math-fallback-image-inline"></span> end</p>' +
        '<p>M <math display="block"><mfrac><mi>a</mi><mi>b</mi></mfrac></math> end</p>' +
        '<p>B <math><mfrac><mi>a</mi></mfrac></math> end</p>' +
        '<p>X <mml:math><mml:mfrac><mml:mi>a</mml:mi><mml:mi>b</mml:mi></mml:mfrac></mml:math> end</p>' +
        '<table><tr><th>T</th></tr><tr><td><math><mi>G</mi>' +
        '<annotation encoding="application/x-tex">|G| \\|G\\|</annotation></math></td></tr></table>';
      const result = yield* fetched('text/html', page);
      for (const text of [
        'K $\\alpha^{2}$ end',
        'W $\\alpha^{2}$ end',
        'M $$\\frac{a}{b}$$ end',
        'X $\\frac{a}{b}$ end',
        // A cell's bars are escaped for the table, which would make |G| a norm.
        '$\\vert G\\vert  \\Vert G\\Vert $',
        // A formula nothing can read keeps its text, and the page.
        'B a end',
      ])
        expect(result).toContain(JSON.stringify(text).slice(1, -1));
    }),
  );
});
