// Node imports
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

interface ElectronTestStubOptions {
  userDataPath?: string;
}

let userDataPath: string | undefined;

function getUserDataPath(): string {
  userDataPath ??= mkdtempSync(join(tmpdir(), 'texra-electron-test-'));
  return userDataPath;
}

export function configureElectronTestStub(
  options: ElectronTestStubOptions,
): void {
  userDataPath = options.userDataPath ?? userDataPath;
}

export function resetElectronTestStub(): void {
  userDataPath = undefined;
}

export const app = {
  getPath: (name: string) =>
    name === 'userData' ? getUserDataPath() : join(getUserDataPath(), name),
};
