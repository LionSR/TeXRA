// Node imports
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Third-party imports
import { afterEach, describe, expect, it, vi } from 'vitest';

// Local imports
import { setLogSink } from '@texra-ai/worldline/node';

// Local imports - test support
import { makeTempDir, useTempDirs } from '@test/support/tempDirPlatform';
import {
  configureElectronTestStub,
  resetElectronTestStub,
} from '@test/desktop/electronTestStub.ts';
import { desktopSourcePath } from '@test/desktop/desktopTestPaths.ts';

interface DesktopAppLogModule {
  readDesktopLogSnapshot(options: { workspaceRoot?: string | undefined }): {
    path: string;
    text: string;
    truncated: boolean;
  };
}

async function loadDesktopAppLogModule(): Promise<DesktopAppLogModule> {
  const cacheKey = randomUUID();
  // cast: a computed import is untyped; the URL names desktopAppLog.ts.
  return import(
    `${pathToFileURL(desktopSourcePath('main', 'desktopAppLog.ts')).href}?${cacheKey}`
  ) as Promise<DesktopAppLogModule>;
}

describe('desktop app log', () => {
  const tempDirs = useTempDirs();

  afterEach(async () => {
    setLogSink(null);
    resetElectronTestStub();
    vi.restoreAllMocks();
  });

  /** Writes a fresh desktop log and points the Electron stub at its dir. */
  async function writeDesktopLog(content: string): Promise<{ root: string }> {
    const root = await makeTempDir('texra-electron-log-', tempDirs);
    const userDataPath = join(root, 'userData');
    const logsPath = join(userDataPath, 'logs');
    const logPath = join(logsPath, 'texra-desktop.log');
    await mkdir(logsPath, { recursive: true });
    await writeFile(logPath, content);
    configureElectronTestStub({ userDataPath });
    return { root };
  }

  it.each([
    ['native separators', 'C:\\work\\project\\paper.tex'],
    [
      'backslashes doubled twice (util.format inspecting an object, then JSON)',
      JSON.stringify(
        JSON.stringify('C:\\work\\project\\paper.tex').slice(1, -1),
      ).slice(1, -1),
    ],
  ])('redacts a workspace path spelled with %s', async (_spelling, logged) => {
    await writeDesktopLog(`Opened ${logged}`);
    const { readDesktopLogSnapshot } = await loadDesktopAppLogModule();

    const snapshot = readDesktopLogSnapshot({
      workspaceRoot: 'C:\\work\\project',
    });

    expect(snapshot.text).toMatch(/^Opened \[path\][\\/]+paper\.tex$/);
    expect(snapshot.text).not.toContain('work');
  });

  it('drops the line a tail read starts inside', async () => {
    // The 160 KiB tail begins after `C:\\work\\pro`, where the rest of the
    // path no longer matches the workspace root.
    const cut = 'Opened C:\\work\\project\\draft.tex\n';
    await writeDesktopLog(`${cut}${'x'.repeat(160 * 1024 - 15)}`);
    const { readDesktopLogSnapshot } = await loadDesktopAppLogModule();

    const snapshot = readDesktopLogSnapshot({
      workspaceRoot: 'C:\\work\\project',
    });

    expect(snapshot.truncated).toBe(true);
    expect(snapshot.text).not.toContain('draft.tex');
  });
});
