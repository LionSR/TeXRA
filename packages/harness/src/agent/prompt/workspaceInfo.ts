import * as os from 'node:os';
import * as path from 'node:path';

import { DateTime, Effect } from 'effect';
import isWsl from 'is-wsl';

import { escapeTextStrict } from '@shared/utils/xmlEscape';
import { workTreeStatus } from '@utils/system/git';
import { commandShell } from '@utils/system/execUtils';

/** The shell the model's commands run in, by name, so it writes that shell's
 *  syntax. */
const shellName = (shell: string): string => {
  const name = path
    .basename(shell)
    .toLowerCase()
    .replace(/\.exe$/, '');
  return name === 'powershell' || name === 'pwsh' ? 'PowerShell' : name;
};

const PLATFORM_NAMES: Partial<Record<NodeJS.Platform, string>> = {
  darwin: 'macOS',
  win32: 'Windows',
  linux: isWsl ? 'Linux/WSL' : 'Linux',
};

/**
 * The `<workspace_info>` block of a run's system text: its workspace root, the
 * directory its commands start from when that is another one, and its host.
 * `offered` are the tools the run offers, by name: the advice before a git
 * command is only for a run offered `bash`.
 */
export const buildWorkspaceInfoBlock = Effect.fn(function* (
  wsPath: string | undefined,
  cwd: string | undefined,
  offered: readonly string[],
) {
  const platform = `${PLATFORM_NAMES[process.platform] ?? process.platform} (${os.arch()})`;
  const shell = shellName(yield* commandShell);
  const date = DateTime.formatIsoDateUtc(yield* DateTime.now);
  const git = wsPath ? yield* workTreeStatus(wsPath) : null;

  const lines: string[] = [];

  if (wsPath) lines.push(`Workspace: ${escapeTextStrict(wsPath)}`);
  if (cwd !== undefined && cwd !== wsPath)
    lines.push(`Working directory: ${escapeTextStrict(cwd)}`);
  lines.push(
    `Platform: ${escapeTextStrict(platform)}`,
    `Shell: ${escapeTextStrict(shell)}`,
    `Date: ${date} (UTC)`,
  );
  if (git) {
    const branchPart = git.branch
      ? `branch=${escapeTextStrict(git.branch)}`
      : 'detached HEAD';
    const parts = ['Git: yes', branchPart];
    if (git.dirty) parts.push('uncommitted changes');
    lines.push(parts.join(', '));
  } else if (wsPath && offered.includes('bash')) {
    lines.push(
      'Git: this workspace is not a git work tree, or git could not be checked. Confirm a repository exists before running git history or status checks.',
    );
  }

  return `\n<workspace_info>\n${lines.join('\n')}\n</workspace_info>`;
});
