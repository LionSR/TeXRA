// Node imports
import * as path from 'node:path';

// Local file imports
import { createFakeHost, type HostRecord } from './fakeHost';
import type { TestApp } from './FakePlatform';
import { makeTempDir } from './tempDirs';

/**
 * Creates a fake host rooted in a fresh temp directory of its own
 * (`<tempDir>/workspace`, and `<tempDir>/storage` as its storage root, which
 * its workspace and global storage lie under), and records the temp
 * directory on `tempDirs` for later cleanup by `useTempDirs`.
 */
export async function createTempDirPlatform(
  prefix: string,
  tempDirs: string[],
  app?: TestApp,
): Promise<HostRecord> {
  const tempDir = await makeTempDir(prefix, tempDirs);
  return createFakeHost({
    ...(app ? { app } : {}),
    workspaceRoot: path.join(tempDir, 'workspace'),
    storageRoot: path.join(tempDir, 'storage'),
  });
}
