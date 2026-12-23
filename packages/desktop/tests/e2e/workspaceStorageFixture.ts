import { cpSync, existsSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Workspace imports
import { PROJECT_STORE_FORMAT } from '@texra-ai/worldline/schemas';

/** Remove a temporary E2E directory without hiding the primary assertion. */
export function cleanupDirectory(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    // Best-effort cleanup must not hide the assertion that failed.
  }
}

/**
 * `use` over a copy of the project store at `storagePath` (its database
 * and write-ahead log): the process that holds a project store accepts no
 * other, so a test reads what it has committed from the files. The copy
 * is removed once `use` returns, or once the promise it returns finishes.
 */
export async function withStoreCopy<A>(
  storagePath: string,
  use: (copy: string) => A | Promise<A>,
): Promise<A> {
  const copy = mkdtempSync(join(tmpdir(), 'texra-e2e-store-copy-'));
  try {
    const database = `texra.${PROJECT_STORE_FORMAT}.db`;
    for (const name of [database, `${database}-wal`]) {
      const file = join(storagePath, name);
      if (existsSync(file)) cpSync(file, join(copy, name));
    }
    return await use(copy);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}
