import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { it } from '@effect/vitest';
import { describe, expect } from 'vitest';

import { Effect } from 'effect';
import { Settings } from '@texra-ai/worldline/plugins';
import { GIT_AUTHOR_NAME_SETTING } from '@texra-ai/worldline/schemas';
import {
  resolveGlobalStoragePath,
  resolveWorkspaceStoragePath,
} from '@texra-ai/worldline/node';
import {
  buildCliContext,
  type BuildCliContextInit,
  type CliContext,
} from '@cli/runtime/platform/cliContext';
import { makeTempDir, useTempDirs } from '@test/support/tempDirs';
import { nodePlatformLayer } from '@test/support/fsTestUtils';
import { withEnv } from '@test/support/testEnv';

const ambient = {
  isCi: true,
  stdinIsTty: false,
  stdoutIsTty: false,
  stderrIsTty: false,
  termIsDumb: false,
  stdoutColorEnabled: false,
  stderrColorEnabled: false,
};

const tempDirs = useTempDirs();

/**
 * Every `buildCliContext` call here gets an empty user-level storage root: the
 * developer's own `~/.texra/v1/global-storage/config.json` must never decide an
 * assertion. Tests that exercise the user layer pass their own `storageRoot`.
 */
async function cliContext(init: BuildCliContextInit): Promise<CliContext> {
  return Effect.runPromise(
    buildCliContext({
      storageRoot: await makeTempDir('texra-cli-storage-', tempDirs),
      ...init,
    }).pipe(withEnv({}), Effect.provide(nodePlatformLayer)),
  );
}

async function workspaceWithConfig(config: string): Promise<string> {
  const workspace = await makeTempDir('texra-cli-context-', tempDirs);
  await mkdir(join(workspace, '.texra'), { recursive: true });
  await writeFile(join(workspace, '.texra', 'config.json'), config);
  return workspace;
}

const authorName = ({ config }: CliContext) =>
  Settings.get(config, GIT_AUTHOR_NAME_SETTING);

describe('CLI context config defaults', () => {
  it("reads a user's own setting from the user files, never the project file", async () => {
    const storageRoot = await makeTempDir('texra-cli-user-config-', tempDirs);
    const globalStorage = resolveGlobalStoragePath(storageRoot);
    await mkdir(globalStorage, { recursive: true });
    await writeFile(
      join(globalStorage, 'config.json'),
      JSON.stringify({ 'texra.git.authorName': 'Everywhere' }),
    );

    // A project file (which a cloned repository can supply) cannot set it,
    // and the ignored key is reported; a telemetry opt-out
    // there is honoured, so it is not...
    const workspace = await workspaceWithConfig(
      JSON.stringify({
        'texra.git.authorName': 'Project',
        'texra.telemetry.enabled': false,
      }),
    );
    const projectContext = await cliContext({
      ambient,
      globalArgs: { cwd: workspace },
      storageRoot,
    });
    expect(authorName(projectContext)).toBe('Everywhere');
    expect(projectContext.configDegradations.join('\n')).toContain(
      'Ignoring "texra.git.authorName"',
    );
    expect(projectContext.configDegradations.join('\n')).not.toContain(
      'texra.telemetry.enabled',
    );

    // ...while the user's own file for that workspace does win over the
    // user-wide one.
    const localDir = resolveWorkspaceStoragePath(
      storageRoot,
      projectContext.cwd,
    );
    await mkdir(localDir, { recursive: true });
    await writeFile(
      join(localDir, 'config.json'),
      JSON.stringify({ 'texra.git.authorName': 'Here' }),
    );
    const here = { ambient, globalArgs: { cwd: workspace }, storageRoot };
    expect(authorName(await cliContext(here))).toBe('Here');

    // The user-wide file decides elsewhere, as it does for the extension and
    // desktop hosts through their roots' config.
    const elsewhere = { ambient, globalArgs: { cwd: tmpdir() }, storageRoot };
    expect(authorName(await cliContext(elsewhere))).toBe('Everywhere');
  });
});

describe('CLI config values a row rejects', () => {
  it("reads a malformed value as its row does in the other hosts, never as another tier's", async () => {
    // A hand-typed string opt-out in the project file.
    const workspace = await workspaceWithConfig(
      JSON.stringify({ 'texra.telemetry.enabled': 'false' }),
    );
    const context = await cliContext({
      ambient,
      globalArgs: { cwd: workspace },
    });

    // The telemetry reader sees the string and stays off; it must not see
    // the row's default `true` in its place.
    expect(context.config.get('telemetry.enabled')).toBe('false');
  });
});

describe('CLI --print wiring', () => {
  it('--print forces headless mode', async () => {
    const context = await cliContext({
      // stdin is a TTY, so without --print this would be interactive.
      ambient: {
        isCi: false,
        stdinIsTty: true,
        stdoutIsTty: true,
        stderrIsTty: true,
        termIsDumb: false,
        stdoutColorEnabled: true,
        stderrColorEnabled: true,
      },
      globalArgs: { cwd: tmpdir(), print: true },
    });
    expect(context.mode).toBe('headless');
  });
});
