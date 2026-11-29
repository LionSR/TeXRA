import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
} from 'node:fs';
import type { ChildProcess } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, test as base, expect } from '@playwright/test';
import { loadDatabaseFixture } from '../../../../scripts/bundle-fixture.mjs';
import { rememberOpenProject } from '../../../../scripts/desktop-package-smoke-environment.mjs';
import { testLaunchEnv } from '../../../../scripts/isolated-home.mjs';
import {
  servicePids,
  stopServices,
} from '../../../../scripts/texra-services.mjs';
import { cleanupDirectory } from './workspaceStorageFixture.js';
import type { ElectronApplication, Locator, Page } from '@playwright/test';

const HERE = import.meta.dirname;
const PACKAGE_ROOT = resolve(HERE, '..', '..');
const MAIN_ENTRY = join(PACKAGE_ROOT, 'dist', 'main', 'index.js');
const HEADLESS = process.env.TEXRA_DESKTOP_E2E_HEADED !== '1';

/**
 * What one test's app runs over: a temporary home, whose `~/.texra` is the
 * data root the app, its background service and a CLI share as they do for a
 * user, and the project the app opens. Electron's own profile is kept in the
 * home too (`--user-data-dir`), so nothing a launch writes leaves it.
 */
export interface Profile {
  readonly home: string;
  readonly dataRoot: string;
  readonly workspaceRoot: string;
}

/** A fresh profile with an empty project; {@link removeProfile} ends it. */
function createProfile(): Profile {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'texra-e2e-home-')));
  const workspaceRoot = join(home, 'project');
  mkdirSync(workspaceRoot);
  // Chromium on Linux reads the certificates it trusts from the user's NSS
  // database; that is the machine's configuration, not TeXRA data, so the
  // home keeps it (a TLS proxy's root, say, for a page a test loads).
  const trust = join(homedir(), '.pki');
  if (existsSync(trust)) symlinkSync(trust, join(home, '.pki'));
  return { home, dataRoot: join(home, '.texra'), workspaceRoot };
}

/** Stop the profile's services and remove its home. */
async function removeProfile(profile: Profile): Promise<void> {
  stopServices(profile.dataRoot, { timeoutMs: 30_000 });
  cleanupDirectory(profile.home);
}

export interface LaunchedApp {
  readonly app: ElectronApplication;
  /** The app's main process, which outlives Playwright's handle on it. */
  readonly process: ChildProcess;
  readonly page: Page;
  readonly profile: Profile;
  /** The renderer's uncaught errors, which a test's teardown expects none of. */
  readonly rendererErrors: string[];
}

type Launch = (
  env?: Record<string, string>,
  options?: LaunchOptions,
) => Promise<LaunchedApp>;

interface LaunchOptions {
  /** Whether the app reaches its service, which the launch then waits for;
   *  false for a profile whose service cannot start. */
  readonly reachesService?: boolean;
  /** Return while the startup window is visible, before the projects open. */
  readonly waitForProjects?: boolean;
}

/**
 * The runner owns each app's lifetime: `profile` is the test's own,
 * `launch` starts the app over it (again after a close, for a relaunch), and
 * `launched` is the first launch. After the test every app still open is
 * closed, the renderers must have thrown nothing, and the profile's services
 * stop. `launchEnv` adds environment variables to every launch of a file
 * (`test.use({ launchEnv })`).
 */
export const test = base.extend<{
  launchEnv: Record<string, string>;
  profile: Profile;
  launch: Launch;
  launched: LaunchedApp;
}>({
  launchEnv: [{}, { option: true }],
  // oxlint-disable-next-line no-empty-pattern -- Playwright reads the fixture's dependencies from this pattern.
  profile: async ({}, use) => {
    const profile = createProfile();
    try {
      await use(profile);
    } finally {
      await removeProfile(profile);
    }
  },
  launch: async ({ profile, launchEnv }, use) => {
    const apps: LaunchedApp[] = [];
    await use(async (env = {}, options = {}) => {
      const launched = await launchTexraApp(
        profile,
        { ...launchEnv, ...env },
        options,
      );
      apps.push(launched);
      return launched;
    });
    for (const launched of apps) await closeTexraApp(launched);
    expect(apps.flatMap((launched) => launched.rendererErrors)).toEqual([]);
  },
  launched: async ({ launch }, use) => {
    await use(await launch());
  },
});

/** Share one desktop app across the tests in this suite. `prepare` can seed
 *  its project before launch. After the suite, close the app, check renderer
 *  errors and release the profile. */
export function beforeAllWithApp(
  ready: (launched: LaunchedApp) => void | Promise<void>,
  prepare?: (profile: Profile) => void | Promise<void>,
): void {
  let profile: Profile | undefined;
  let launched: LaunchedApp | undefined;
  test.beforeAll(async () => {
    profile = createProfile();
    await prepare?.(profile);
    launched = await launchTexraApp(profile);
    await ready(launched);
  });
  test.afterAll(async () => {
    try {
      if (launched) {
        await closeTexraApp(launched);
        expect(launched.rendererErrors).toEqual([]);
      }
    } finally {
      if (profile) await removeProfile(profile);
    }
  });
}

export { expect };

/** `locator`'s bounding box, which a visible element has. */
export async function box(locator: Locator) {
  const found = await locator.boundingBox();
  if (found === null) throw new Error(`${String(locator)} has no bounding box`);
  return found;
}

export async function openDesktopAppearance(page: Page) {
  await page.locator('#shellSettings').click();
  const settings = page.locator('wa-dialog.desktop-settings-overlay');
  await expect(settings).toHaveJSProperty('open', true);
  await settings.getByRole('tab', { name: 'General', exact: true }).click();
  await settings.locator('[data-section="appearance"]').click();
  const select = settings.locator('#settings-select-theme');
  await expect(select).toBeVisible();
  return select;
}

export async function chooseDesktopTheme(
  page: Page,
  theme: 'light' | 'dark' | 'system',
) {
  const select = await openDesktopAppearance(page);
  await select.click();
  await select.locator(`wa-option[value="${theme}"]`).click();
  await expect(select).toHaveJSProperty('value', theme);
  await page.locator('.desktop-settings-close').click();
  await expect(
    page.locator('wa-dialog.desktop-settings-overlay'),
  ).toHaveJSProperty('open', false);
}

/** Resolve project storage through the production path function in the fixture bundle. */
export async function findWorkspaceStoragePath(
  profile: Profile,
): Promise<string> {
  const fixture = await loadDatabaseFixture();
  return fixture.resolveWorkspaceStoragePath(
    profile.dataRoot,
    realpathSync(profile.workspaceRoot),
  );
}

/**
 * Launch the TeXRA Electron desktop app over `profile`, opening its project.
 *
 * Assumes the renderer + main bundles are already built (`pnpm --filter
 * @texra/desktop build` or the individual `build:main`/`build:preload`/
 * `build:renderer` scripts). The harness intentionally does NOT rebuild on
 * every test — that would blow the per-suite budget.
 */
async function launchTexraApp(
  profile: Profile,
  env: Record<string, string> = {},
  { reachesService = true, waitForProjects = true }: LaunchOptions = {},
): Promise<LaunchedApp> {
  if (!existsSync(MAIN_ENTRY)) {
    throw new Error(
      `Electron main bundle missing at ${MAIN_ENTRY}. ` +
        `Run \`pnpm --filter @texra/desktop build\` first.`,
    );
  }

  // The app reopens what the profile remembers; there is no launch flag.
  await rememberOpenProject(profile.dataRoot, profile.workspaceRoot);
  const app = await electron.launch({
    args: [
      MAIN_ENTRY,
      `--user-data-dir=${join(profile.home, 'electron-profile')}`,
    ],
    cwd: PACKAGE_ROOT,
    env: {
      ...process.env,
      ...testLaunchEnv(profile.home),
      NODE_ENV: 'production',
      ...env,
      // Electron's offscreen renderer keeps native windows, Dock and focus
      // out of the developer's session. Playwright's headless option alone
      // does not control an application launched through _electron.
      TEXRA_DESKTOP_HEADLESS: HEADLESS ? '1' : '0',
    },
  });

  const page = await app.firstWindow();
  const rendererErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error')
      console.error(`[desktop renderer] ${message.text()}`);
  });
  page.on('pageerror', (error) => {
    console.error('[desktop renderer]', error);
    rendererErrors.push(error.message);
  });
  // Resize the native window, not Playwright's renderer viewport. Calling
  // page.setViewportSize() installs a fixed emulation viewport in Electron:
  // the BrowserWindow can then grow while CSS `vw`/`vh` stay frozen at the
  // original size, leaving a dead white region on the right and bottom.
  // Keeping the canonical capture size at the BrowserWindow layer preserves
  // deterministic screenshots while exercising real desktop resize behavior.
  const launched = {
    app,
    process: app.process(),
    page,
    profile,
    rendererErrors,
  };
  await resizeWindow(launched, 1280, 800);
  // Wait for the actual renderer, independently of native window visibility.
  await page.waitForSelector('#app', { state: 'attached' });
  if (waitForProjects)
    await page.waitForFunction(
      () => document.body.dataset.desktopReady === 'true',
      undefined,
      { timeout: 20_000 },
    );
  // Every launch is the service's client, as a user's is; the service it
  // starts listens before the test begins, so the teardown finds it.
  if (reachesService && process.platform !== 'win32')
    await expect
      .poll(() => servicePids(profile.dataRoot).length, {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
  if (HEADLESS) await assertOffscreen(app);
  else
    await expect
      .poll(() =>
        app.evaluate(
          ({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().at(0)?.isVisible() ?? false,
        ),
      )
      .toBe(true);
  return launched;
}

/** Set the native window's content size (see {@link launchTexraApp}). */
export async function resizeWindow(
  { app }: LaunchedApp,
  width: number,
  height: number,
): Promise<void> {
  await app.evaluate(
    ({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows().at(0);
      if (!window) throw new Error('TeXRA window was not found.');
      window.setContentSize(size.width, size.height);
    },
    { width, height },
  );
}

async function assertOffscreen(app: ElectronApplication): Promise<void> {
  const windows = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().map((window) => ({
      visible: window.isVisible(),
      focused: window.isFocused(),
      offscreen: window.webContents.isOffscreen(),
    })),
  );
  for (const window of windows)
    expect(window).toEqual({ visible: false, focused: false, offscreen: true });
}

/**
 * Close `launched`'s app, unless it has already exited, and wait for its
 * process to exit. Playwright's own close also waits for every process that
 * holds the app's pipes to it, and the background service the app started
 * inherits them, so that close finishes only once the profile's services stop
 * ({@link removeProfile}).
 */
export async function closeTexraApp(launched: LaunchedApp): Promise<void> {
  const child = launched.process;
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) =>
    child.once('exit', () => resolve()),
  );
  try {
    if (HEADLESS) await assertOffscreen(launched.app);
  } finally {
    launched.app.close().catch((error: unknown) => {
      console.error('[desktop e2e] close', error);
    });
    await exited;
  }
}

export async function dismissOnboarding(page: Page): Promise<void> {
  // A fresh profile shows the welcome page inside <progress-app>'s shadow
  // tree; without skipping it, E2E tests exercise onboarding instead of the
  // launcher and can miss task-composer regressions. Its skip is "Skip for
  // now" without a model and "Skip setup" with one.
  await page
    .waitForFunction(
      () => {
        const root = document.querySelector('progress-app')?.shadowRoot;
        return root?.querySelector('welcome-page, session-composer') != null;
      },
      undefined,
      { timeout: 15_000 },
    )
    .catch(() => undefined);
  const skip = page.locator(
    'welcome-page :is(#onboardingSkipButton, #onboardingSkipSetupButton)',
  );
  const canSkip = await skip.isVisible().catch(() => false);
  if (canSkip) {
    // Programmatic activation: the card may sit under a transient overlay.
    await skip.evaluate((button: HTMLElement) => button.click());
    await skip.waitFor({ state: 'detached', timeout: 5000 });
  }

  // The launcher can render before main.ts has finished registering its
  // desktop shell listeners. Wait for the renderer's explicit readiness
  // marker so the first command after onboarding is never dropped.
  await page.waitForFunction(
    () => document.body.dataset.desktopReady === 'true',
    undefined,
    { timeout: 10_000 },
  );
}

export async function showLauncher(launched: LaunchedApp): Promise<void> {
  await launched.page.locator('#shellNewTask').click();
  await launched.page.waitForFunction(
    () => {
      return (
        document
          .querySelector('progress-app')
          ?.shadowRoot?.querySelector('session-composer.launch-composer') !=
        null
      );
    },
    undefined,
    { timeout: 5000 },
  );
}

type DesktopWorkbenchKind = 'logs';

/** Open a workbench tab as the native menu's View item does. */
export async function openWorkbench(
  launched: LaunchedApp,
  kind: DesktopWorkbenchKind,
): Promise<void> {
  await launched.page.evaluate(() => {
    window.postMessage(
      { command: 'desktop:runCommand', id: 'texra.desktop.showLogs' },
      '*',
    );
  });
  await launched.page.waitForFunction(
    (targetKind) => {
      const tab = document.querySelector<HTMLElement>(
        `.shell-dock-tab[data-kind="${targetKind}"]`,
      );
      const surface = document.querySelector<HTMLElement>(
        `[data-desktop-view="${targetKind}"]`,
      );
      return tab != null && surface != null;
    },
    kind,
    { timeout: 5000 },
  );
}

/**
 * Open the Settings popup and activate the tab named `tab` (its wire panel name,
 * which is also the nav button's `data-panel` value), waiting until that page
 * button reports `data-active="true"` so callers never race the previous
 * tab's render.
 */
export async function setSettingsTab(
  launched: LaunchedApp,
  tab: string,
): Promise<void> {
  await launched.page.evaluate(() => {
    window.postMessage({ command: 'desktop:openSettings' }, '*');
  });
  // The dialog is open once it holds focus: a wa-dialog focuses itself on
  // the animation frame after it opens, so a key pressed before then goes to
  // whatever it moves focus away from.
  await launched.page.waitForFunction(
    () => {
      const dialog = document.querySelector(
        'wa-dialog.desktop-settings-overlay',
      );
      return (
        dialog?.querySelector('settings-app') != null &&
        dialog.contains(document.activeElement)
      );
    },
    undefined,
    { timeout: 5000 },
  );
  await launched.page.evaluate((panel) => {
    window.postMessage({ command: 'setTab', tab: panel }, '*');
  }, tab);
  await launched.page.waitForFunction(
    (activePanel) => {
      const settingsApp = document.querySelector('settings-app');
      const root = settingsApp?.shadowRoot;
      if (!root) return false;
      return (
        root.querySelector(
          `.settings-page-button[data-panel="${activePanel}"][data-active="true"]`,
        ) != null
      );
    },
    tab,
    { timeout: 10_000 },
  );
}
