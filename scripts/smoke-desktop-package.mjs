// Launches the packaged desktop app on a fresh home and waits until it has
// opened a project and its background service listens.
//
//   node scripts/smoke-desktop-package.mjs
import { createHash } from 'node:crypto';
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

import {
  buildDesktopSmokeEnvironment,
  rememberOpenProject,
} from './desktop-package-smoke-environment.mjs';
import { servicePids, stopServices } from './texra-services.mjs';

const READY_TIMEOUT_MS = 30_000;
const CLOSE_TIMEOUT_MS = 10_000;
const LOG_CHARS = 32_000;

const desktopRoot = join(import.meta.dirname, '..', 'packages', 'desktop');
const desktopRequire = createRequire(join(desktopRoot, 'package.json'));
const { _electron: electron } = desktopRequire('@playwright/test');
const { parse } = desktopRequire('yaml');

const MAC_APP = 'TeXRA.app/Contents/MacOS/TeXRA';
const executables = {
  darwin: [
    `mac-universal/${MAC_APP}`,
    `mac-arm64/${MAC_APP}`,
    `mac/${MAC_APP}`,
  ],
  linux: ['linux-unpacked/texra'],
  win32: ['win-unpacked/TeXRA.exe'],
}[process.platform].map((path) => join(desktopRoot, 'dist-packaged', path));
const executablePath = executables.find((path) => existsSync(path));
if (!executablePath) {
  throw new Error(`Package the app first; none of:\n${executables.join('\n')}`);
}

// Copied in beside the bundles. electron-builder only warns when a source is
// absent, and the app starts without them.
const RESOURCES = [
  'app.asar.unpacked/node_modules/node-pty/package.json',
  'resources/plugins',
  'resources/traceViewer/index.html',
  'serve/texra-serve.mjs',
];

// A publishable installer must be able to find the next update, and
// the feed for this release must point to the bytes CI will upload.
async function verifyUpdate(resources, version) {
  const config = parse(readFileSync(join(resources, 'app-update.yml'), 'utf8'));
  if (!config.updaterCacheDirName)
    throw new Error('Missing update cache directory in app-update.yml');
  if (process.platform === 'win32' && !config.publisherName?.length)
    throw new Error('Windows updates require a signing publisher.');
  const [feed, suffix] = {
    darwin: ['latest-mac.yml', 'mac-universal.zip'],
    linux: ['latest-linux.yml', 'linux-x86_64.AppImage'],
    win32: ['latest.yml', 'win-x64.exe'],
  }[process.platform];
  const dir = join(desktopRoot, 'dist-packaged');
  const manifest = parse(readFileSync(join(dir, feed), 'utf8'));
  const name = `TeXRA-${version}-${suffix}`;
  const file = join(dir, name);
  const [entry] = manifest.files;
  if (
    manifest.version !== version ||
    manifest.files.length !== 1 ||
    manifest.packages != null ||
    entry.url !== name ||
    entry.size !== statSync(file).size
  )
    throw new Error(`${feed} does not describe ${name}`);
  const hash = createHash('sha512');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (entry.sha512 !== hash.digest('base64'))
    throw new Error(`${name} does not match the checksum in ${feed}`);
}

const root = mkdtempSync(join(tmpdir(), 'texra-package-smoke-'));
const profile = join(root, 'profile');
const dataRoot = join(profile, '.texra');
const workspace = join(root, 'workspace');
mkdirSync(profile);
mkdirSync(workspace);

let log = '';
const record = (text) => {
  log = `${log}${text}`.slice(-LOG_CHARS);
};

let app;
try {
  await rememberOpenProject(dataRoot, workspace);
  app = await electron.launch({
    executablePath,
    args: [`--user-data-dir=${join(profile, 'user-data')}`],
    cwd: workspace,
    env: {
      ...buildDesktopSmokeEnvironment(process.env, { profile }),
      TEXRA_DESKTOP_HEADLESS: '1',
    },
    timeout: READY_TIMEOUT_MS,
  });
  app.process().stdout.on('data', record);
  app.process().stderr.on('data', record);

  const failed = Promise.withResolvers();
  app.on('console', (message) => {
    record(`[main ${message.type()}] ${message.text()}\n`);
    if (message.type() === 'error') failed.reject(new Error(message.text()));
  });
  app.context().on('page', (page) => page.on('pageerror', failed.reject));

  const ready = (async () => {
    const resources = await app.evaluate(() => process.resourcesPath);
    const absent = RESOURCES.filter(
      (path) => !existsSync(join(resources, path)),
    );
    if (absent.length > 0)
      throw new Error(`Not packaged: ${absent.join(', ')}`);

    if (process.env.VERIFY_DESKTOP_UPDATE === 'true')
      await verifyUpdate(
        resources,
        await app.evaluate(({ app }) => app.getVersion()),
      );

    const page = await app.firstWindow({ timeout: READY_TIMEOUT_MS });
    page.on('pageerror', failed.reject);
    page.on('console', (message) =>
      record(`[renderer ${message.type()}] ${message.text()}\n`),
    );
    await page.waitForSelector('body[data-desktop-ready="true"]', {
      timeout: READY_TIMEOUT_MS,
    });
    // TeXRA has no background service on Windows.
    const deadline = Date.now() + READY_TIMEOUT_MS;
    while (process.platform !== 'win32' && !servicePids(dataRoot).length) {
      if (Date.now() > deadline) throw new Error('No service is listening.');
      await sleep(100);
    }
  })();
  await Promise.race([ready, failed.promise]);
  console.log(`The packaged app opened its project: ${executablePath}`);
} catch (error) {
  console.error(`${log}\nThe packaged app did not open its project.`);
  throw error;
} finally {
  if (app) {
    // Wait for the process, not for Playwright's close: that also waits for
    // the service, which inherits the app's pipes.
    const child = app.process();
    const exited = new Promise((resolve) => child.once('exit', resolve));
    if (child.exitCode === null && child.signalCode === null) {
      void app.close().catch(() => {});
      await Promise.race([
        exited,
        sleep(CLOSE_TIMEOUT_MS, undefined, { ref: false }),
      ]);
      child.kill('SIGKILL');
    }
  }
  // The app's service is detached and outlives it; it stops before its home
  // goes.
  stopServices(dataRoot, { timeoutMs: 30_000 });
  rmSync(root, {
    force: true,
    maxRetries: 3,
    recursive: true,
    retryDelay: 100,
  });
}
