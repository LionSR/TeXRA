import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Locator } from '@playwright/test';

import { processExists } from '../../../../scripts/texra-services.mjs';

import {
  beforeAllWithApp,
  box,
  dismissOnboarding,
  pushToRenderer,
  expect,
  test,
  type LaunchedApp,
} from './electronApp.js';
import { cleanupDirectory } from './workspaceStorageFixture.js';

// Real offscreen Electron: exercise grid changes at resource boundaries, not
// screenshots of a mocked layout or implementation-shaped reducer assertions.
let launched: LaunchedApp;
test.describe.configure({ mode: 'serial' });
const panel = (kind: string) =>
  launched.page.locator(
    `.shell-project-workbench:not([hidden]) .shell-dock-surface[data-kind="${kind}"]:visible`,
  );
const tab = (kind: string) =>
  launched.page.locator(
    `.shell-project-workbench:not([hidden]) .shell-dock-tab[data-kind="${kind}"]`,
  );

async function menu(group: Locator, label: string) {
  const dropdown = group.locator('.shell-dock-actions wa-dropdown');
  await dropdown.locator('wa-button[slot="trigger"]').click();
  await dropdown.locator('wa-dropdown-item').filter({ hasText: label }).click();
}
function groupOf(tab: Locator) {
  return tab.locator(
    'xpath=ancestor::*[contains(concat(" ", normalize-space(@class), " "), " dv-groupview ")]',
  );
}
/** Set the native window's outer size. */
async function setWindowSize(width: number, height: number) {
  await launched.app.evaluate(
    ({ BrowserWindow }, size) => {
      const window = BrowserWindow.getAllWindows().at(0);
      if (!window) throw new Error('TeXRA window was not found.');
      window.setSize(size.width, size.height);
    },
    { width, height },
  );
}
/** Commands address sessions by their storage key. The row shows the folder. */
async function sessionOf(workbench: Locator): Promise<string> {
  const key = await workbench.getAttribute('data-session');
  if (!key) throw new Error('The active workbench has no session.');
  return key;
}
async function openFile(name: string) {
  await launched.page.locator('#shellToggleSidePanel').click();
  await panel('files')
    .locator(`.desktop-editor-tree-row[data-path="${name}"]`)
    .click();
}
async function moveTab(
  source: Locator,
  destination: Locator,
  edge: 'right' | 'bottom' | 'center',
  inspectPreview = false,
) {
  const a = await box(source);
  const b = await box(destination);
  const targetGroup = await box(groupOf(source));
  await launched.page.mouse.move(
    a.x + Math.min(a.width / 2, 45),
    a.y + a.height / 2,
  );
  await launched.page.mouse.down();
  await launched.page.mouse.move(a.x + 15, a.y + a.height + 15, { steps: 5 });
  const preview = launched.page.locator('.dv-drop-target-anchor:visible');
  if (inspectPreview) {
    // A tab leaving a group with another tab previews exactly the new group's
    // bounds. Inspect every side before committing a split, in both themes.
    for (const theme of ['light', 'dark'] as const) {
      await launched.page.emulateMedia({ colorScheme: theme });
      for (const side of ['left', 'top', 'right', 'bottom'] as const) {
        let x = b.x + b.width / 2;
        let y = b.y + b.height / 2;
        if (side === 'left') x = b.x + 32;
        if (side === 'right') x = b.x + b.width - 32;
        if (side === 'top') y = b.y + 32;
        if (side === 'bottom') y = b.y + b.height - 32;
        await launched.page.mouse.move(x, y, { steps: 8 });
        await expect(preview).toHaveCSS('border-top-style', 'solid');
        await expect(preview).not.toHaveCSS(
          'background-color',
          'rgba(0, 0, 0, 0)',
        );
        const r = await box(preview);
        const horizontal = side === 'left' || side === 'right';
        expect(
          Math.abs(r.width - targetGroup.width / (horizontal ? 2 : 1)),
        ).toBeLessThan(2);
        expect(
          Math.abs(r.height - targetGroup.height / (horizontal ? 1 : 2)),
        ).toBeLessThan(2);
        expect(
          Math.abs(
            r.x -
              targetGroup.x -
              (side === 'right' ? targetGroup.width / 2 : 0),
          ),
        ).toBeLessThan(2);
        expect(
          Math.abs(
            r.y -
              targetGroup.y -
              (side === 'bottom' ? targetGroup.height / 2 : 0),
          ),
        ).toBeLessThan(2);
        expect(await groupOf(source).boundingBox()).toEqual(targetGroup);
      }
      await launched.page.screenshot({
        path: test.info().outputPath(`split-preview-${theme}.png`),
        animations: 'disabled',
      });
    }
  }
  await launched.page.mouse.move(
    edge === 'right' ? b.x + b.width - 32 : b.x + b.width / 2,
    edge === 'bottom' ? b.y + b.height - 32 : b.y + b.height / 2,
    { steps: 15 },
  );
  await expect(preview).toBeVisible();
  const previewBounds = await box(preview);
  await launched.page.mouse.up();
  await expect(preview).toHaveCount(0);
  if (inspectPreview) {
    await expect
      .poll(async () => {
        const result = await box(groupOf(source));
        return Object.entries(previewBounds).every(
          ([key, value]) =>
            Math.abs(result[key as keyof typeof result] - value) < 2,
        );
      })
      .toBe(true);
  }
}

beforeAllWithApp(
  async (app) => {
    launched = app;
    await dismissOnboarding(launched.page);
  },
  ({ workspaceRoot }) => {
    writeFileSync(
      join(workspaceRoot, 'first.ts'),
      'export const firstDocument = true;\n',
    );
    writeFileSync(
      join(workspaceRoot, 'second.ts'),
      '\uFEFFexport const secondDocument = true;\n',
    );
    for (const name of ['third', 'fourth'])
      writeFileSync(
        join(workspaceRoot, `${name}.ts`),
        `export const ${name}Document = true;\n`,
      );
    mkdirSync(join(workspaceRoot, 'sections', 'proofs'), { recursive: true });
    writeFileSync(join(workspaceRoot, 'sections', 'proofs', 'lemma.txt'), '');
  },
);

test('splits in both directions, keeps the explorer and agent, and restores the grid', async () => {
  const { page } = launched;
  await expect(panel('agent').locator('session-composer')).toBeVisible();
  // An explicitly split empty group must offer an immediate way to remove it.
  const groupsBeforeSplit = await page.locator('.dv-groupview').count();
  await menu(groupOf(tab('agent')), 'Split right');
  const closeEmpty = page.getByRole('button', {
    name: 'Close pane',
    exact: true,
  });
  await expect(closeEmpty).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('empty-group-actions.png'),
  });
  await closeEmpty.click();
  await expect(page.locator('.dv-groupview')).toHaveCount(groupsBeforeSplit);
  await openFile('first.ts');
  await expect(panel('editor').locator('.view-lines')).toContainText(
    'firstDocument',
  );
  await expect(panel('files')).toBeVisible();
  await expect(panel('agent')).toBeVisible();
  const treeBounds = await panel('files').boundingBox();
  await openFile('second.ts');
  await expect(panel('editor').locator('.view-lines')).toContainText(
    'secondDocument',
  );
  // Monaco consumes the byte order mark. The clean document still
  // represents the same file when this tab opens again.
  const selection = panel('editor').locator('.selected-text').first();
  await panel('editor').locator('.view-line').first().click();
  await page.keyboard.press('Home');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(selection).toBeVisible();
  // Reactivating a cached clean document reads external edits into the existing model.
  writeFileSync(
    join(launched.profile.workspaceRoot, 'first.ts'),
    'export const firstDocument = true; // external update\n',
  );
  await openFile('first.ts');
  await expect(panel('editor').locator('.view-lines')).toContainText(
    'external update',
  );
  await openFile('second.ts');
  await expect(panel('editor').locator('.view-lines')).toContainText(
    'secondDocument',
  );
  await expect(selection).toBeVisible();
  expect(await panel('files').boundingBox()).toEqual(treeBounds);
  const second = page.locator(
    '.shell-dock-tab[data-tab-id="workbench:editor:second.ts"]',
  );
  await moveTab(second, panel('editor'), 'bottom', true);
  await expect(panel('editor')).toHaveCount(2);
  const editors = panel('editor');
  const [upper, lower] = await Promise.all([
    box(editors.first()),
    box(editors.nth(1)),
  ]);
  expect(Math.abs(upper.x - lower.x)).toBeLessThan(2);
  expect(Math.abs(upper.y - lower.y)).toBeGreaterThan(100);
  const first = page.locator(
    '.shell-dock-tab[data-tab-id="workbench:editor:first.ts"]',
  );
  await moveTab(
    second,
    page.locator(
      '.shell-dock-editor[data-panel-id="workbench:editor:first.ts"]:visible',
    ),
    'right',
  );
  await expect
    .poll(async () => {
      const a = await box(groupOf(first));
      const b = await box(groupOf(second));
      return Math.abs(a.y - b.y) < 2 && b.x > a.x + 100;
    })
    .toBe(true);
  // A right-click uses viewport coordinates even inside an offset split group.
  const clickedTab = await box(first);
  const clickPoint = {
    x: clickedTab.x + 12,
    y: clickedTab.y + clickedTab.height / 2,
  };
  await page.mouse.click(clickPoint.x, clickPoint.y, { button: 'right' });
  const contextMenu = page.locator('.shell-dock-tab-menu[open]');
  await expect(contextMenu.getByRole('menu')).toBeVisible();
  await expect
    .poll(async () => {
      const bounds = await box(contextMenu.getByRole('menu'));
      return Math.abs(bounds.x - clickPoint.x);
    })
    .toBeLessThan(2);
  await expect
    .poll(async () => {
      const bounds = await box(contextMenu.getByRole('menu'));
      return Math.abs(bounds.y - clickPoint.y);
    })
    .toBeLessThan(3);
  await page.screenshot({
    path: test.info().outputPath('tab-context-menu.png'),
    animations: 'disabled',
  });
  await page.keyboard.press('Escape');
  // Return the second tab through its keyboard-accessible context menu.
  await second.locator('xpath=..').focus();
  await page.keyboard.press('Shift+F10');
  const moveChoice = page
    .locator('.shell-dock-tab-menu[open]')
    .locator('wa-dropdown-item')
    .filter({ hasText: 'Move to first.ts' });
  await moveChoice.click();
  await expect(panel('editor')).toHaveCount(1);
  await expect(
    groupOf(first).locator('.shell-dock-tab[data-kind="editor"]'),
  ).toHaveCount(2);
  await menu(groupOf(second), 'Split down');
  await expect(panel('editor')).toHaveCount(2);
  // The outer edge makes a full-height column alongside the whole workspace,
  // independently of the nested editor split under the pointer.
  const workspace = await box(page.locator('.shell-dock:visible'));
  const sourceTab = await box(second);
  await page.mouse.move(sourceTab.x + 24, sourceTab.y + sourceTab.height / 2);
  await page.mouse.down();
  await page.mouse.move(
    workspace.x + workspace.width - 6,
    workspace.y + workspace.height / 2,
    { steps: 20 },
  );
  const columnPreview = page.locator('.dv-drop-target-anchor:visible');
  await expect(columnPreview).toBeVisible();
  const columnBounds = await box(columnPreview);
  expect(columnBounds.width).toBeGreaterThan(160);
  expect(Math.abs(columnBounds.height - workspace.height)).toBeLessThan(2);
  await page.screenshot({
    path: test.info().outputPath('column-preview.png'),
    animations: 'disabled',
  });
  await page.mouse.up();
  await expect
    .poll(async () => {
      const result = await box(groupOf(second));
      return Object.entries(columnBounds).every(
        ([key, value]) =>
          Math.abs(result[key as keyof typeof result] - value) < 2,
      );
    })
    .toBe(true);
  // Resize the actual sash and keep this grid across a reload.
  const sash = page.locator('.shell-dock .dv-sash.dv-enabled:visible').first();
  const bounds = await box(sash);
  await page.mouse.move(
    bounds.x + bounds.width / 2,
    bounds.y + bounds.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(
    bounds.x + bounds.width / 2 + 40,
    bounds.y + bounds.height / 2,
    { steps: 8 },
  );
  await page.mouse.up();
  await page.screenshot({
    path: test.info().outputPath('docked-workspace.png'),
    animations: 'disabled',
  });
  const before = await panel('editor').evaluateAll((nodes) =>
    nodes.map((node) => {
      const r = node.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    }),
  );
  await page.reload();
  await expect(panel('editor')).toHaveCount(2);
  // Each restored editor shows its document again.
  for (const editor of await panel('editor').all())
    await expect(editor.locator('.view-lines')).toContainText(
      'Document = true',
    );
  await expect
    .poll(async () => {
      const after = await panel('editor').evaluateAll((nodes) =>
        nodes.map((node) => {
          const r = node.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        }),
      );
      return after.every((r, i) =>
        Object.entries(r).every(
          ([key, value]) =>
            Math.abs(value - (before[i]?.[key as keyof typeof r] ?? NaN)) < 3,
        ),
      );
    })
    .toBe(true);
  await expect(panel('agent')).toBeVisible();
  // New task reveals Agent without disturbing document groups.
  await page.getByRole('button', { name: 'New Task', exact: true }).click();
  await expect(panel('agent').locator('session-composer')).toBeVisible();
  await expect(panel('editor')).toHaveCount(2);
  await setWindowSize(960, 760);
  await expect(panel('editor')).toHaveCount(2);
  await page.screenshot({
    path: test.info().outputPath('docked-compact.png'),
    animations: 'disabled',
  });
  await setWindowSize(1280, 860);
});

test('moves live terminals and unsaved editors without recreating resources', async () => {
  const { page, app } = launched;
  const first = page.locator(
    '.shell-dock-tab[data-tab-id="workbench:editor:first.ts"]',
  );
  const source = page.locator(
    '.shell-dock-editor[data-panel-id="workbench:editor:first.ts"]:visible',
  );
  await source.locator('.view-line').first().click();
  const platform = await app.evaluate(() => process.platform);
  const mod = platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+End`);
  await page.keyboard.type('// retained edit');
  await expect(source.locator('.view-lines')).toContainText('retained edit');
  const editorNode = await source.locator('.monaco-editor').elementHandle();
  await page.locator('#shellToggleTerminalPanel').click();
  const terminal1 = tab('terminal').first();
  const terminalSurface1 = page.locator(
    '.shell-dock-terminal[data-panel-id="workbench:terminal:1"] .desktop-terminal-surface',
  );
  const pidPath = join(launched.profile.workspaceRoot, 'terminal.pid');
  await terminalSurface1.locator('.xterm').click();
  await page.keyboard.type(`printf '%s' "$$" > '${pidPath}'`);
  await page.keyboard.press('Enter');
  await expect
    .poll(() => existsSync(pidPath) && readFileSync(pidPath, 'utf8').trim())
    .toMatch(/^\d+$/);
  const pid = Number(readFileSync(pidPath, 'utf8'));
  const terminalNode = await terminalSurface1.elementHandle();
  await page.locator('#shellToggleTerminalPanel').click();
  await expect(tab('terminal')).toHaveCount(1);
  await menu(groupOf(terminal1), 'Terminal');
  const terminal2 = tab('terminal').last();
  await menu(groupOf(terminal2), 'Split right');
  await expect(panel('terminal')).toHaveCount(2);
  expect(await terminalNode?.evaluate((node) => node.isConnected)).toBe(true);
  expect(process.kill(pid, 0)).toBe(true);
  await moveTab(first, panel('agent'), 'right');
  expect(await editorNode?.evaluate((node) => node.isConnected)).toBe(true);
  await expect(
    page.locator(
      '.shell-dock-editor[data-panel-id="workbench:editor:first.ts"]:visible .view-lines',
    ),
  ).toContainText('retained edit');
  // Closing the unsaved editor asks in a styled dialog; Keep editing keeps it.
  await first.locator('.shell-dock-tab-close wa-button').click();
  const discard = page.locator('wa-dialog.desktop-discard-overlay[open]');
  await expect(discard).toContainText('first.ts has unsaved changes');
  await page.screenshot({
    path: test.info().outputPath('discard-unsaved-dialog.png'),
    animations: 'disabled',
  });
  await discard.locator('.desktop-discard-cancel').click();
  await expect(discard).toHaveCount(0);
  expect(await editorNode?.evaluate((node) => node.isConnected)).toBe(true);
  await page
    .locator(
      '.shell-dock-editor[data-panel-id="workbench:editor:first.ts"]:visible .view-line',
    )
    .first()
    .click();
  await page.keyboard.press(`${mod}+z`);
  await expect(
    page.locator(
      '.shell-dock-editor[data-panel-id="workbench:editor:first.ts"]:visible .view-lines',
    ),
  ).not.toContainText('retained edit');
  await page.keyboard.press(`${mod}+s`);
  // Closing one PTY releases only that session.
  await terminal1.locator('.shell-dock-tab-close wa-button').click();
  await expect.poll(() => processExists(pid)).toBe(false);
  await expect(panel('terminal')).toHaveCount(1);
});

test('restarts an exited terminal in its own tab', async () => {
  const { page } = launched;
  // A terminal of this case's own, closed again at its end.
  const before = await tab('terminal').count();
  await menu(groupOf(tab('agent')), 'Terminal');
  await expect(tab('terminal')).toHaveCount(before + 1);
  const ownTab = tab('terminal').nth(before);
  const tabId = await ownTab.getAttribute('data-tab-id');
  const surface = page.locator(
    `.shell-dock-terminal[data-panel-id="${tabId}"] .desktop-terminal-surface`,
  );
  const restart = surface.getByRole('button', { name: 'Restart' });
  // The terminal paints the theme's terminal background in the scheme the
  // window shows, here the light one.
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  const terminalBackground = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.backgroundColor = 'var(--wa-color-terminal-background)';
    document.body.append(probe);
    const color = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return color;
  });
  await expect(surface.locator('.xterm-scrollable-element')).toHaveCSS(
    'background-color',
    terminalBackground,
  );
  await surface.locator('.xterm').click();
  await page.keyboard.type('exit');
  await page.keyboard.press('Enter');
  await expect(restart).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('terminal-exited.png'),
  });
  await restart.click();
  await expect(restart).toHaveCount(0);
  // The new shell takes input: it writes its pid where the test can read it.
  const pidPath = join(launched.profile.workspaceRoot, 'restarted.pid');
  await page.keyboard.type(`printf '%s' "$$" > '${pidPath}'`);
  await page.keyboard.press('Enter');
  await expect
    .poll(() => existsSync(pidPath) && readFileSync(pidPath, 'utf8').trim())
    .toMatch(/^\d+$/);
  await ownTab.locator('.shell-dock-tab-close wa-button').click();
  await expect(tab('terminal')).toHaveCount(before);
  await page.emulateMedia({ colorScheme: null });
});

test('runs what is typed before a terminal has a shell', async () => {
  const { page } = launched;
  // A terminal asks for its shell once it has a layout box, so hiding the
  // surface holds a new terminal at the moment before that.
  const hidden = await page.addStyleTag({
    content: '.desktop-terminal-surface { display: none !important; }',
  });
  const before = await tab('terminal').count();
  await menu(groupOf(tab('agent')), 'Terminal');
  await expect(tab('terminal')).toHaveCount(before + 1);
  const ownTab = tab('terminal').nth(before);
  const tabId = await ownTab.getAttribute('data-tab-id');
  const typedPath = join(launched.profile.workspaceRoot, 'typed-early.txt');
  // A paste reaches the terminal as typing does, and needs no focus, which a
  // hidden surface cannot take.
  await page
    .locator(
      `.shell-dock-terminal[data-panel-id="${tabId}"] .xterm-helper-textarea`,
    )
    .evaluate((textarea, text) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData }));
    }, `printf typed > '${typedPath}'\n`);
  // During docking the terminal may first get a very narrow box. The
  // screen must not reflow to two columns while the shell still uses 20.
  await hidden.evaluate((style) => {
    style.textContent = '.desktop-terminal-surface { width: 36px !important; }';
  });
  await setWindowSize(1160, 800);
  const surface = page.locator(
    `.shell-dock-terminal[data-panel-id="${tabId}"] .desktop-terminal-surface`,
  );
  await expect(surface).toHaveCSS('width', '36px');
  await expect
    .poll(() => existsSync(typedPath) && readFileSync(typedPath, 'utf8'))
    .toBe('typed');
  await expect
    .poll(() =>
      surface.locator('.xterm-screen').evaluate((el) => el.clientWidth),
    )
    .toBeGreaterThan(100);
  await hidden.evaluate((style) => style.parentNode?.removeChild(style));
  // Restore the normal pane width.
  await setWindowSize(1180, 800);
  await setWindowSize(1280, 860);
  await ownTab.locator('.shell-dock-tab-close wa-button').click();
  await expect(tab('terminal')).toHaveCount(before);
});

test('preserves each project’s grid and unsaved editor when switching projects', async () => {
  const { page, app } = launched;
  const otherPath = mkdtempSync(join(tmpdir(), 'texra-dock-other-'));
  writeFileSync(
    join(otherPath, 'first.ts'),
    'export const otherProject = true;\n',
  );
  const workbench = page.locator('.shell-project-workbench:not([hidden])');
  const projectA = await sessionOf(workbench);
  // Give the offscreen command a terminal group before measuring the grid.
  await page.locator('#shellToggleTerminalPanel').click();
  await expect(tab('terminal').first()).toBeVisible();
  await openFile('first.ts');
  const editorA = panel('editor').and(
    page.locator('[data-panel-id="workbench:editor:first.ts"]'),
  );
  await editorA.locator('.view-line').first().click();
  await page.keyboard.type('// project A draft ');
  await expect(editorA.locator('.view-lines')).toContainText('project A draft');
  const retained = await editorA.locator('.monaco-editor').elementHandle();
  const groupCount = await page
    .locator('.shell-project-workbench:not([hidden]) .dv-groupview')
    .count();
  try {
    await app.evaluate(({ dialog }, directory) => {
      dialog.showOpenDialog = async () => ({
        canceled: false,
        filePaths: [directory],
      });
    }, otherPath);
    await page
      .getByRole('button', { name: 'Open Project Folder', exact: true })
      .click();
    await expect(page.locator('.shell-project-row')).toHaveCount(2);
    const projectB = await sessionOf(workbench);
    expect(projectB).not.toBe(projectA);
    await expect(panel('agent')).toBeVisible();
    await expect(tab('terminal')).toHaveCount(0);
    await openFile('first.ts');
    await expect(panel('editor').locator('.view-lines')).toContainText(
      'otherProject',
    );
    // An explicit command addressed to an offscreen project still runs there.
    const commandOutput = join(
      launched.profile.workspaceRoot,
      'background-command.txt',
    );
    await pushToRenderer(launched, {
      command: 'desktop:terminal:openCommand',
      session: projectA,
      initialCommand: `printf background > '${commandOutput}'`,
    });
    await expect
      .poll(
        () => existsSync(commandOutput) && readFileSync(commandOutput, 'utf8'),
      )
      .toBe('background');
    await expect(workbench).toHaveAttribute('data-session', projectB);
    // Back through the palette: Switch Project lists the other open project.
    await page.locator('#shellCommands').click();
    const palette = page.locator('.desktop-command-palette');
    await palette
      .locator('[data-command-id="texra.desktop.switchProject"]')
      .click();
    await expect(palette.locator('.desktop-command-palette-item')).toHaveCount(
      1,
    );
    await page.screenshot({
      path: test.info().outputPath('switch-project.png'),
    });
    await palette.locator(`[data-command-id="${projectA}"]`).click();
    await expect(page.locator('.desktop-command-palette[open]')).toHaveCount(0);
    await expect(workbench).toHaveAttribute('data-session', projectA);
    await expect(
      panel('editor').filter({ hasText: 'project A draft' }),
    ).toBeVisible();
    expect(await retained?.evaluate((node) => node.isConnected)).toBe(true);
    await expect(
      page.locator('.shell-project-workbench:not([hidden]) .dv-groupview'),
    ).toHaveCount(groupCount);
    const platform = await app.evaluate(() => process.platform);
    await panel('editor')
      .filter({ hasText: 'project A draft' })
      .locator('.view-line')
      .first()
      .click();
    await page.keyboard.press(platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await page.keyboard.press(platform === 'darwin' ? 'Meta+s' : 'Control+s');
  } finally {
    cleanupDirectory(otherPath);
  }
});

test('folders stay open when the project is listed again', async () => {
  await launched.page.locator('#shellToggleSidePanel').click();
  const row = (path: string) =>
    panel('files').locator(`.desktop-editor-tree-row[data-path="${path}"]`);
  await row('sections').click();
  await row('sections/proofs').click();
  await expect(row('sections/proofs/lemma.txt')).toBeVisible();
  writeFileSync(
    join(launched.profile.workspaceRoot, 'sections', 'proofs', 'new.txt'),
    '',
  );
  await panel('files')
    .getByRole('button', { name: 'Refresh file list' })
    .click();
  await expect(row('sections/proofs/new.txt')).toBeVisible();
  await expect(row('sections/proofs/lemma.txt')).toBeVisible();
});

test('Close pane asks about each unsaved editor in turn', async () => {
  const { page } = launched;
  const names = ['third.ts', 'fourth.ts'];
  for (const name of names) {
    await openFile(name);
    const editor = panel('editor').and(
      page.locator(`[data-panel-id="workbench:editor:${name}"]`),
    );
    await editor.locator('.view-line').first().click();
    await page.keyboard.type('// unsaved ');
    await expect(editor.locator('.view-lines')).toContainText('unsaved');
  }
  const editorTab = (name: string) =>
    page.locator(`.shell-dock-tab[data-tab-id="workbench:editor:${name}"]`);
  await menu(groupOf(editorTab('fourth.ts')), 'Close pane');
  const dialog = page.locator('wa-dialog.desktop-discard-overlay[open]');
  // One question per unsaved editor, in the group's order: the first is
  // discarded, the second kept.
  await expect(dialog).toContainText('has unsaved changes');
  const asked = (await dialog.textContent()) ?? '';
  const [discarded, kept] = asked.includes('third.ts')
    ? ['third.ts', 'fourth.ts']
    : ['fourth.ts', 'third.ts'];
  await dialog.locator('.desktop-discard-confirm').click();
  await expect(editorTab(discarded)).toHaveCount(0);
  await expect(dialog).toContainText(`${kept} has unsaved changes`);
  await dialog.locator('.desktop-discard-cancel').click();
  await expect(dialog).toHaveCount(0);
  await expect(editorTab(kept)).toHaveCount(1);
  // Leave nothing unsaved behind: discard the kept editor too.
  await editorTab(kept).locator('.shell-dock-tab-close wa-button').click();
  await dialog.locator('.desktop-discard-confirm').click();
  await expect(editorTab(kept)).toHaveCount(0);
});
