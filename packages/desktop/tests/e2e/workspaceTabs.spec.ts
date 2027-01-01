import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
  edge: 'right' | 'bottom',
) {
  const a = await box(source);
  const b = await box(destination);
  await launched.page.mouse.move(
    a.x + Math.min(a.width / 2, 45),
    a.y + a.height / 2,
  );
  await launched.page.mouse.down();
  await launched.page.mouse.move(a.x + 15, a.y + a.height + 15, { steps: 5 });
  await launched.page.mouse.move(
    edge === 'right' ? b.x + b.width - 32 : b.x + b.width / 2,
    edge === 'bottom' ? b.y + b.height - 32 : b.y + b.height / 2,
    { steps: 15 },
  );
  const preview = launched.page.locator('.dv-drop-target-anchor:visible');
  await expect(preview).toBeVisible();
  await launched.page.mouse.up();
  await expect(preview).toHaveCount(0);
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
  },
);

test('splits the editors, keeps the explorer and agent, and restores the grid', async () => {
  const { page } = launched;
  await expect(panel('agent').locator('session-composer')).toBeVisible();
  await openFile('first.ts');
  await expect(panel('editor').locator('.view-lines')).toContainText(
    'firstDocument',
  );
  await expect(panel('files')).toBeVisible();
  await expect(panel('agent')).toBeVisible();
  await openFile('second.ts');
  await expect(panel('editor').locator('.view-lines')).toContainText(
    'secondDocument',
  );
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

  await moveTab(
    page.locator('.shell-dock-tab[data-tab-id="workbench:editor:second.ts"]'),
    panel('editor'),
    'bottom',
  );
  await expect(panel('editor')).toHaveCount(2);
  await page.reload();
  await expect(panel('editor')).toHaveCount(2);
  // Each restored editor shows its document again.
  for (const editor of await panel('editor').all())
    await expect(editor.locator('.view-lines')).toContainText(
      'Document = true',
    );
  await expect(panel('agent')).toBeVisible();
  await page.screenshot({
    path: test.info().outputPath('docked-workspace.png'),
    animations: 'disabled',
  });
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
