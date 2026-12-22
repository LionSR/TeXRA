// Node imports
import { resolve } from 'node:path';

// Local imports - test support
import { REPO_ROOT } from '@test/support/repoRoot';

const DESKTOP_SRC_DIR = resolve(REPO_ROOT, 'packages', 'desktop', 'src');

export function desktopSourcePath(...segments: string[]): string {
  return resolve(DESKTOP_SRC_DIR, ...segments);
}
