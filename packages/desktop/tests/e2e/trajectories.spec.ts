import { rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  beforeAllWithApp,
  box,
  chooseDesktopTheme,
  dismissOnboarding,
  expect,
  openDesktopAppearance,
  openWorkbench,
  resizeWindow,
  setSettingsTab,
  showLauncher,
  test,
  type LaunchedApp,
} from './electronApp.js';

/**
 * Standalone-trajectory audit suite: one launch walks the critical user
 * journeys identified in issue #3643 (workspace open, settings, the
 * workbenches) and asserts the renderer surfaces a sane UI for each.
 * `screenshots.spec.ts` captures the same surfaces for visual review.
 */

let launched: LaunchedApp;

beforeAllWithApp(async (app) => {
  launched = app;
  // Dismiss the first-run walkthrough so it doesn't intercept clicks.
  await dismissOnboarding(launched.page);
  // The app opens the project the profile remembers, under its name.
  await expect(
    launched.page.locator('.shell-project-name').first(),
  ).toContainText(basename(launched.profile.workspaceRoot));
});

// The Settings popup is modal; a journey that opened it must not leave it
// over the next one's clicks.
test.afterEach(async () => {
  // `open = false` only starts the hide animation; wait until it has left
  // the top layer.
  await launched.page.evaluate(async () => {
    const dialog = document.querySelector<HTMLElement & { open: boolean }>(
      'wa-dialog.desktop-settings-overlay',
    );
    if (!dialog?.open) return;
    const hidden = new Promise<void>((resolve) => {
      const onHide = (event: Event) => {
        if (event.target !== dialog) return;
        dialog.removeEventListener('wa-after-hide', onHide);
        resolve();
      };
      dialog.addEventListener('wa-after-hide', onHide);
    });
    dialog.open = false;
    await hidden;
  });
});

test('the Memory tab offers both memory folders', async () => {
  await setSettingsTab(launched, 'memory');
  const tab = launched.page.locator('memory-tab');
  await expect(tab.getByText('Open your memory folder')).toBeVisible();
  await expect(
    tab.getByText("Open this project's memory folder"),
  ).toBeVisible();
});

/**
 * Trajectory 4 — Logs view: the Logs workbench renders the desktop log
 * viewer (header and actions) and an entry the app logged, with its level
 * icon centred.
 */
test('logs workbench renders the desktop log viewer', async () => {
  await openWorkbench(launched, 'logs');
  const header = launched.page.locator('.desktop-log-viewer-header');
  await expect(header).toBeVisible();
  // Header has Refresh / Copy / Export / Open Folder buttons.
  const actions = launched.page.locator(
    '.desktop-log-viewer-actions wa-button',
  );
  await expect(actions).toHaveCount(4);

  // The viewer's content has one writer, the main process, which posts the
  // log again whenever its file changes. A snapshot posted into the
  // renderer from here would be replaced by the next real one, so the entry
  // goes through the app's own log.
  await launched.app.evaluate(() => {
    console.info('Geometry check');
  });
  const infoSurface = launched.page
    .locator('.desktop-log-entry[data-level="info"]')
    .filter({ hasText: 'Geometry check' })
    .locator('.desktop-log-entry-level-icon');
  await expect(infoSurface).toBeVisible();
  const iconOffset = await infoSurface.evaluate((surface) => {
    const icon = surface.querySelector<HTMLElement>('wa-icon');
    const svg = icon?.shadowRoot?.querySelector<SVGElement>('svg');
    if (!icon || !svg) throw new Error('Log info icon was not rendered.');
    const surfaceRect = surface.getBoundingClientRect();
    const iconRect = icon.getBoundingClientRect();
    const svgRect = svg.getBoundingClientRect();
    const centerOffset = (rect: DOMRect) => ({
      x:
        (rect.left + rect.right) / 2 -
        (surfaceRect.left + surfaceRect.right) / 2,
      y:
        (rect.top + rect.bottom) / 2 -
        (surfaceRect.top + surfaceRect.bottom) / 2,
    });
    return {
      host: centerOffset(iconRect),
      svg: centerOffset(svgRect),
    };
  });
  expect(iconOffset).toEqual({
    host: { x: 0, y: 0 },
    svg: { x: 0, y: 0 },
  });
  // Closed from its own tab, so the next workbench has the dock.
  const logsTab = launched.page.locator('.shell-dock-tab[data-kind="logs"]');
  await logsTab.locator('.shell-dock-tab-close wa-button').click();
  await expect(logsTab).toHaveCount(0);
});

/**
 * Trajectory 18 — in-app Review workbench.
 *
 * `desktopDiffHost` posts `desktop:showDiff` to the renderer; the renderer
 * opens a persistent Review tab containing `<texra-diff-view>` and a changed
 * file tree. We simulate the IPC by `window.postMessage`-ing the same payload
 * and assert the workbench opens and shows the supplied title and both sides
 * of the change.
 */
test('desktop:showDiff opens the in-app Review workbench', async () => {
  const payload = {
    command: 'desktop:showDiff',
    previewId: 'trajectory-review',
    title: 'Compare paper.tex',
    displayPath: 'paper.tex',
    originalText: '\\documentclass{article}\nold body\n',
    proposedText: '\\documentclass{article}\nnew body\n',
    additions: 1,
    deletions: 1,
    language: 'latex',
  };

  await launched.page.evaluate((message) => {
    const session = document.querySelector<HTMLElement>(
      '.shell-project-workbench:not([hidden])',
    )?.dataset.session;
    window.postMessage({ ...message, session }, '*');
  }, payload);

  const reviewTab = launched.page.locator(
    '.shell-dock-tab[data-kind="review"]',
  );
  await expect(reviewTab).toBeVisible();
  const review = launched.page.locator('.desktop-review-pane');
  await expect(review).toBeVisible();
  await expect(review.locator('.desktop-review-summary strong')).toHaveText(
    'Compare paper.tex',
  );
  await expect(review.locator('.desktop-review-file')).toContainText(
    'paper.tex',
  );
  const counts = review.locator('.desktop-review-summary .file-stats');
  await expect(counts).toContainText('+1');
  await expect(counts).toContainText('-1');
  // Both sides of the change, as the diff editor renders them.
  const diff = review.locator('.monaco-diff-editor');
  await expect(diff).toContainText('old body');
  await expect(diff).toContainText('new body');

  // A close for a diff the pane no longer holds leaves the tab standing.
  await launched.page.evaluate(() => {
    window.postMessage(
      {
        command: 'desktop:closeDiff',
        previewId: 'a-superseded-preview',
        session: document.querySelector<HTMLElement>(
          '.shell-project-workbench:not([hidden])',
        )?.dataset.session,
      },
      '*',
    );
  });
  await expect(
    launched.page.locator('.shell-dock-tab[data-kind="review"]'),
  ).toHaveCount(1);

  // Close via desktop:closeDiff naming the diff it opened — the Review tab
  // should close.
  await launched.page.evaluate(() => {
    window.postMessage(
      {
        command: 'desktop:closeDiff',
        previewId: 'trajectory-review',
        session: document.querySelector<HTMLElement>(
          '.shell-project-workbench:not([hidden])',
        )?.dataset.session,
      },
      '*',
    );
  });
  await expect(
    launched.page.locator('.shell-dock-tab[data-kind="review"]'),
  ).toHaveCount(0);
});

/** A PDF of `pages` blank pages, generated so no real document is a fixture. */
function blankPdf(pages: number): string {
  const kids = Array.from({ length: pages }, (_, page) => `${page + 3} 0 R`);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pages} >>`,
    ...kids.map(
      () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
    ),
  ];
  let body = '%PDF-1.4\n';
  const entries = objects.map((object, index) => {
    const entry = `${String(body.length).padStart(10, '0')} 00000 n `;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return entry;
  });
  const size = objects.length + 1;
  return [
    `${body}xref\n0 ${size}`,
    '0000000000 65535 f ',
    ...entries,
    `trailer\n<< /Size ${size} /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`,
  ].join('\n');
}

/** The host opens compiled PDFs in the originating project's workbench. */
test('desktop:showPdf opens and closes an in-app PDF workbench', async () => {
  const { page } = launched;
  const pdfPath = join(launched.profile.workspaceRoot, 'output.pdf');
  const pdfUrl = pathToFileURL(pdfPath).href;
  writeFileSync(pdfPath, blankPdf(2));
  const session = await page
    .locator('.shell-project-workbench:not([hidden])')
    .getAttribute('data-session');
  const pdfTab = page.locator('.shell-dock-tab[data-kind="pdf"]');
  const frame = page.locator('iframe.shell-workbench-pdf-frame');
  const showPdf = (build: number) =>
    page.evaluate(
      ({ session, pdfUrl, build }) => {
        window.postMessage(
          {
            command: 'desktop:showPdf',
            session,
            title: 'output.pdf',
            pdfUrl,
            build,
          },
          '*',
        );
      },
      { session, pdfUrl, build },
    );

  await showPdf(1);
  await expect(pdfTab).toBeVisible();
  await expect(pdfTab.locator('xpath=..')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(pdfTab).toContainText('output.pdf');
  await expect(frame).toHaveAttribute('src', pdfUrl);
  await expect(frame).toHaveAttribute('title', 'output.pdf');
  // Chromium's viewer is a page of its own inside the pane's frame, and it
  // lists one thumbnail per page of the PDF it read.
  await expect
    .poll(
      async () =>
        (await page
          .frame({ url: /^chrome-extension:/ })
          ?.getByRole('tab')
          .count()) ?? 0,
    )
    .toBe(2);
  const pane = page.locator('.shell-workbench-pdf');
  await expect(frame).toBeVisible();
  await expect(pane.getByRole('alert')).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath('pdf-rendered.png') });

  // The file is deleted and the tab reloads: the pane says so in place of the
  // viewer, and still offers the PDF to another application.
  rmSync(pdfPath);
  await showPdf(2);
  await expect(pane.getByRole('alert')).toContainText(
    "Couldn't load output.pdf. The file is no longer on disk.",
  );
  await expect(frame).toBeHidden();
  await expect(
    pane.getByRole('button', { name: 'Open externally' }),
  ).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('pdf-missing.png') });

  const rejectedUrl = page.waitForEvent('console', (message) =>
    message.text().includes('Dropped a malformed desktop:showPdf push'),
  );
  await page.evaluate((session) => {
    window.postMessage(
      {
        command: 'desktop:showPdf',
        session,
        title: 'malicious',
        pdfUrl: 'http://evil.com/x.pdf',
        build: 1,
      },
      '*',
    );
  }, session);
  await rejectedUrl;
  await expect(pdfTab).toHaveCount(1);
  await expect(frame).toHaveAttribute('src', pdfUrl);

  // A PDF is a workbench tab, closed from its own tab like any other.
  await pdfTab.locator('.shell-dock-tab-close wa-button').click();
  await expect(pdfTab).toHaveCount(0);
  await expect(frame).toHaveCount(0);
});

test('command palette opens and dismisses', async () => {
  const { page } = launched;
  await showLauncher(launched);
  await page.locator('#shellCommands').click();
  const palette = page.locator('.desktop-command-palette');
  await expect(palette).toHaveAttribute('open');
  await expect(palette.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.desktop-command-palette[open]')).toHaveCount(0);
});

// The vertical settings navigation must remain operable by keyboard, and
// its controls must stay reachable when the native window shrinks.
test('settings navigation works by keyboard and stays reachable in a small window', async () => {
  const { page } = launched;
  await setSettingsTab(launched, 'general');
  const settings = page.locator('wa-dialog.desktop-settings-overlay');
  const pages = settings.getByRole('tablist', { name: 'Settings pages' });
  await expect(pages).toHaveAttribute('aria-orientation', 'vertical');
  const tabs = pages.getByRole('tab');
  await expect(tabs.first()).toHaveAccessibleName('General');
  await tabs.first().focus();
  await page.keyboard.press('ArrowDown');
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  // Crossing a visual group heading still advances to the next page.
  await page.keyboard.press('ArrowDown');
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');

  await resizeWindow(launched, 960, 640);
  try {
    await expect(settings.getByRole('tabpanel')).toBeVisible();
    await settings.getByRole('tab', { name: 'Agents', exact: true }).click();
    await expect(settings.locator('skills-tab')).toBeVisible();
    await settings.getByRole('tab', { name: 'Plugins', exact: true }).click();
    await settings
      .getByRole('button', { name: 'Goal Mode', exact: true })
      .click();
    // A toggle row keeps its switch beside its label, centred on it.
    const availability = settings.locator(
      'plugin-card .settings-row.is-toggle',
    );
    const label = await box(availability.locator('.settings-row-label'));
    const toggle = await box(
      settings.getByRole('switch', {
        name: 'Available to agents',
        exact: true,
      }),
    );
    expect(toggle.x).toBeGreaterThan(label.x + label.width);
    expect(
      Math.abs(label.y + label.height / 2 - (toggle.y + toggle.height / 2)),
    ).toBeLessThan(2);
  } finally {
    await resizeWindow(launched, 1280, 800);
  }
});

// Last: it reloads the renderer and leaves the theme on "system".
test('appearance settings override the system and remember the choice', async () => {
  const { page } = launched;
  async function expectTheme(theme: 'light' | 'dark') {
    await expect(page.locator('body')).toHaveClass(
      new RegExp(`vscode-${theme}`),
    );
    await expect(page.locator('html')).toHaveCSS('color-scheme', theme);
  }

  await page.emulateMedia({ colorScheme: 'light' });
  await expectTheme('light');
  const lightBackground = await page
    .locator('.shell-frame')
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  await chooseDesktopTheme(page, 'dark');
  await expectTheme('dark');
  await expect(page.locator('.shell-frame')).not.toHaveCSS(
    'background-color',
    lightBackground,
  );
  // Selecting the current choice must retain a valid single selection.
  await chooseDesktopTheme(page, 'dark');
  await page.reload();
  await expectTheme('dark');
  const themeControl = await openDesktopAppearance(page);
  await expect(themeControl).toHaveJSProperty('value', 'dark');
  await page.locator('.desktop-settings-close').click();

  await page.emulateMedia({ colorScheme: 'dark' });
  await chooseDesktopTheme(page, 'light');
  await expectTheme('light');
  await expect(page.locator('.shell-frame')).toHaveCSS(
    'background-color',
    lightBackground,
  );
  await page.emulateMedia({ colorScheme: 'light' });
  await page.emulateMedia({ colorScheme: 'dark' });
  await expectTheme('light');
  await chooseDesktopTheme(page, 'system');
  await expectTheme('dark');
  async function readWindowChrome() {
    return launched.app.evaluate(({ BrowserWindow, nativeTheme }) => ({
      themeSource: nativeTheme.themeSource,
      background:
        BrowserWindow.getAllWindows()[0]?.getBackgroundColor().toLowerCase() ??
        '',
    }));
  }

  await page.emulateMedia({ colorScheme: 'light' });
  await expectTheme('light');
  await expect
    .poll(readWindowChrome)
    .toEqual({ themeSource: 'system', background: '#fbfcfe' });
  await chooseDesktopTheme(page, 'dark');
  await expect
    .poll(readWindowChrome)
    .toEqual({ themeSource: 'dark', background: '#16191d' });
  // Toggling light forced-colors on must hand nativeTheme back to `system`
  // and switch native chrome to light rather than keeping the dark override.
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'light' });
  await expect(page.locator('body')).toHaveClass(/vscode-high-contrast/);
  await expect
    .poll(readWindowChrome)
    .toEqual({ themeSource: 'system', background: '#fbfcfe' });
  await page.emulateMedia({ forcedColors: 'active', colorScheme: 'dark' });
  await expect
    .poll(readWindowChrome)
    .toEqual({ themeSource: 'system', background: '#16191d' });
  await page.emulateMedia({ forcedColors: 'none', colorScheme: 'dark' });
  await expectTheme('dark');
  await chooseDesktopTheme(page, 'system');
  await expectTheme('dark');

  // Verify shadow tokens and comma-separated edge highlights resolve to valid
  // shadows in both themes (light-dark() on whole shadows or `, none` in a
  // list would collapse the computed box-shadow to `none`).
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await expectTheme(theme);
    const computedShadows = await page.evaluate(() => {
      const probe = document.createElement('div');
      document.body.append(probe);
      const read = (value: string) => {
        probe.style.boxShadow = '';
        probe.style.boxShadow = value;
        return getComputedStyle(probe).boxShadow;
      };
      const results = {
        focusHalo: read('var(--wa-field-focus-halo)'),
        shadowS: read('var(--wa-shadow-s)'),
        shadowM: read('var(--wa-shadow-m)'),
        shadowL: read('var(--wa-shadow-l)'),
        dialogShadow: read(
          'var(--desktop-shadow-lg), var(--desktop-edge-highlight)',
        ),
        menuShadow: read(
          'var(--wa-shadow-m), var(--wa-surface-edge-highlight, inset 0 0 0 0 transparent)',
        ),
      };
      probe.remove();
      return results;
    });
    for (const [key, value] of Object.entries(computedShadows)) {
      expect(value, `${theme} ${key}`).not.toBe('none');
    }
  }
});
