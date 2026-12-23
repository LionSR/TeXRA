import { cpSync, readdirSync, rmSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
    for (const name of readdirSync(storagePath)) {
      if (/^texra\.project-v\d+\.db(-wal)?$/.test(name))
        cpSync(join(storagePath, name), join(copy, name));
    }
    return await use(copy);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}
