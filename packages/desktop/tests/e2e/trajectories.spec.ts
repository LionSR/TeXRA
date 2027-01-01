import { rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import {
  beforeAllWithApp,
  chooseDesktopTheme,
  dismissOnboarding,
  expect,
  openDesktopAppearance,
  pushToRenderer,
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

async function activeSession(): Promise<string> {
  const session = await launched.page
    .locator('.shell-project-workbench:not([hidden])')
    .getAttribute('data-session');
  if (!session) throw new Error('No active project session.');
  return session;
}

test('Review shows the newest edit opened', async () => {
  const session = await activeSession();
  const show = (previewId: string, body: string) =>
    pushToRenderer(launched, {
      command: 'desktop:showDiff',
      session,
      previewId,
      title: 'Compare paper.tex',
      displayPath: 'paper.tex',
      originalText: '\\documentclass{article}\nold body\n',
      proposedText: `\\documentclass{article}\n${body}\n`,
      additions: 1,
      deletions: 1,
    });
  await show('first', 'new body');

  const reviewTab = launched.page.locator(
    '.shell-dock-tab[data-kind="review"]',
  );
  await expect(reviewTab).toBeVisible();
  const review = launched.page.locator('.desktop-review-pane');
  await expect(review).toBeVisible();
  await expect(review.locator('.desktop-review-summary strong')).toHaveText(
    'Compare paper.tex',
  );
  await expect(review.locator('wa-tree-item[data-kind="file"]')).toContainText(
    'paper.tex',
  );
  const counts = review.locator('.desktop-review-summary .file-stats');
  await expect(counts).toContainText('+1');
  await expect(counts).toContainText('-1');
  // Both sides of the change, as the diff editor renders them.
  const diff = review.locator('.monaco-diff-editor');
  await expect(diff).toContainText('old body');
  await expect(diff).toContainText('new body');

  await show('second', 'another edit');
  await expect(diff).toContainText('another edit');
  await reviewTab.locator('.shell-dock-tab-close wa-button').click();
  await expect(reviewTab).toHaveCount(0);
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
  const session = await activeSession();
  const pdfTab = page.locator('.shell-dock-tab[data-kind="pdf"]');
  const frame = page.locator('iframe.shell-workbench-pdf-frame');
  const showPdf = (build: number) =>
    pushToRenderer(launched, {
      command: 'desktop:showPdf',
      session,
      title: 'output.pdf',
      pdfUrl,
      build,
    });

  await showPdf(1);
  await expect(pdfTab).toBeVisible();
  await expect(pdfTab.locator('xpath=..')).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(pdfTab).toContainText('output.pdf');
  await expect(frame).toHaveAttribute('src', /^texra:.*\/output\.pdf$/);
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
    'Could not load output.pdf. The file is no longer on disk.',
  );
  await expect(frame).toBeHidden();
  await expect(
    pane.getByRole('button', { name: 'Open externally' }),
  ).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('pdf-missing.png') });

  // A PDF is a workbench tab, closed from its own tab like any other.
  await pdfTab.locator('.shell-dock-tab-close wa-button').click();
  await expect(pdfTab).toHaveCount(0);
  await expect(frame).toHaveCount(0);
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
  await page
    .locator('.desktop-settings-overlay')
    .getByRole('button', { name: 'Close', exact: true })
    .click();

  await page.emulateMedia({ colorScheme: 'dark' });
  await chooseDesktopTheme(page, 'light');
  await expectTheme('light');
  await expect(page.locator('.shell-frame')).toHaveCSS(
    'background-color',
    lightBackground,
  );
  await chooseDesktopTheme(page, 'system');
  await expectTheme('dark');
});
