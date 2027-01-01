import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { createServer as createProxy } from 'node:http';
import { createServer as createSite } from 'node:https';
import { type AddressInfo, connect, type Socket } from 'node:net';
import { dirname, join } from 'node:path';
import { json } from 'node:stream/consumers';

import { testLaunchEnv } from '../../../../scripts/isolated-home.mjs';
import {
  serviceLogPath,
  servicePids,
} from '../../../../scripts/texra-services.mjs';
import {
  dismissOnboarding,
  expect,
  type Profile,
  test,
} from './electronApp.js';
import { serveModel, startTask, useModelAt } from './modelEndpoint.js';

/**
 * An agent searches Delphi.science with the tools a fresh profile has, and
 * keeps what it finds in the project. The model and the site are local: the
 * project's `.env` names a proxy, as a person behind one would, and the proxy
 * leads delphi.science to a server with a certificate made for this test. The
 * app, its service, the script sandbox and the MCP client are the real ones.
 */

test.skip(process.platform === 'win32', 'no service runs on Windows yet');

const SERVICE = join(
  import.meta.dirname,
  '../../../extension/serve/texra-serve.mjs',
);

const FOUND = 'arxiv/2610.20058  A bound on lattice gaps  (1 response)';

/** One request of MCP 2026-07-28, as the site reads it. */
interface SiteRequest {
  readonly id: number;
  readonly method: string;
  readonly params: {
    readonly name?: string;
    readonly arguments?: Readonly<Record<string, unknown>>;
  };
}

/** A key and a certificate for delphi.science, written under `directory`. */
function siteCertificate(directory: string) {
  const key = join(directory, 'site.key');
  const cert = join(directory, 'site.crt');
  execFileSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2'],
      ...['-subj', '/CN=delphi.science'],
      ...['-addext', 'subjectAltName=DNS:delphi.science'],
      ...['-keyout', key, '-out', cert],
    ],
    { stdio: 'pipe' },
  );
  return { key, cert };
}

/** Start the profile's service, trusting `cert`, before its app does: a
 *  service the app starts is given no variable that names a certificate. */
async function startService({ home, dataRoot }: Profile, cert: string) {
  const logPath = serviceLogPath(dataRoot);
  mkdirSync(dirname(logPath), { recursive: true, mode: 0o700 });
  const log = openSync(logPath, 'a', 0o600);
  spawn(process.execPath, [SERVICE, 'service', 'run'], {
    detached: true,
    stdio: ['ignore', log, log],
    env: { ...testLaunchEnv(home), NODE_EXTRA_CA_CERTS: cert },
  }).unref();
  closeSync(log);
  await expect
    .poll(() => servicePids(dataRoot).length, { timeout: 30_000 })
    .toBe(1);
}

/** Serve delphi.science behind a proxy on a local port. `asked` holds the
 *  hosts the proxy was asked for and the tool calls the site received. */
async function serveDelphi(files: { key: string; cert: string }) {
  const asked = { hosts: new Set<string>(), calls: [] as unknown[] };
  const site = createSite(
    { key: readFileSync(files.key), cert: readFileSync(files.cert) },
    async (request, reply) => {
      // cast: the app's own MCP client wrote the body.
      const { id, method, params } = (await json(request)) as SiteRequest;
      if (method === 'tools/call')
        asked.calls.push([params.name, params.arguments]);
      const result =
        method === 'server/discover'
          ? { supportedVersions: ['2026-07-28'], capabilities: { tools: {} } }
          : { content: [{ type: 'text', text: FOUND }] };
      reply.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          result: {
            resultType: 'complete',
            ttlMs: 0,
            cacheScope: 'private',
            ...result,
          },
        }),
      );
    },
  );
  site.listen(0, '127.0.0.1');
  await once(site, 'listening');
  // cast: a server listening on a TCP port has an address record.
  const sitePort = (site.address() as AddressInfo).port;

  const tunnels = new Set<Socket>();
  const proxy = createProxy();
  proxy.on('connect', (request, client: Socket, head: Buffer) => {
    asked.hosts.add(request.url ?? '');
    if (request.url !== 'delphi.science:443') {
      client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
      return;
    }
    const upstream = connect(sitePort, '127.0.0.1', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(client);
      client.pipe(upstream);
    });
    for (const socket of [client, upstream]) {
      tunnels.add(socket);
      // The app closes its connections as it quits.
      socket.on('error', () => socket.destroy());
    }
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  // cast: as above.
  const { port } = proxy.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    asked,
    close: () => {
      for (const socket of tunnels) socket.destroy();
      proxy.close();
      site.close();
    },
  };
}

test('an agent searches Delphi.science and keeps what it finds', async ({
  profile,
  launch,
}) => {
  const certificate = siteCertificate(profile.home);
  const delphi = await serveDelphi(certificate);
  const { server, url } = await serveModel((request) => {
    // The request that titles the task offers no tools.
    if (!request.tools?.length) return 'Find recent work';
    if (request.input.some(({ type }) => type === 'function_call_output'))
      return 'One recent paper has a response.';
    return {
      title: 'Search Delphi',
      code: `const { output } = await tools.delphi_search({ q: 'ti:"lattice gaps"', limit: 5 });
await tools.write_file({ path: 'related.md', content: output });
return output;`,
    };
  });
  try {
    writeFileSync(
      join(profile.workspaceRoot, '.env'),
      `HTTPS_PROXY=${delphi.url}\nNO_PROXY=127.0.0.1\n`,
    );
    useModelAt(url, profile.dataRoot);
    await startService(profile, certificate.cert);
    const launched = await launch();
    const { page } = launched;
    await dismissOnboarding(page);
    // Nothing reaches the site before the agent asks.
    expect(delphi.asked.hosts).not.toContain('delphi.science:443');
    expect(servicePids(profile.dataRoot)).toHaveLength(1);
    await startTask(launched, 'Find recent work on lattice gaps');

    await expect(page.locator('run-conversation')).toContainText(
      'One recent paper has a response.',
    );
    expect(delphi.asked.calls).toEqual([
      ['search', { q: 'ti:"lattice gaps"', limit: 5 }],
    ]);
    const related = join(profile.workspaceRoot, 'related.md');
    expect(readFileSync(related, 'utf8')).toContain(FOUND);
    await test.info().attach('related.md', { path: related });
    await page.screenshot({
      path: test.info().outputPath('delphi-search.png'),
      animations: 'disabled',
    });
  } finally {
    server.close();
    server.closeAllConnections();
    delphi.close();
  }
});
