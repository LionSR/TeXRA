import { layer } from '@effect/vitest';
import { Effect } from 'effect';
import { afterEach, beforeEach, expect, vi } from 'vitest';

import { runCli } from '@cli/commands/root';
import { useCapturedStdio } from '@test/cli/fixtures/streamWriteSpy';
import { createFakeHost } from '@test/support/fakeHost';
import { makeTempDir, useTempDirs } from '@test/support/tempDirs';
import { FakeHost, SessionGraph, TestSession } from '@test/support/testKernel';

// Live clock: the CLI's entry runs in real time.
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'runCli usage output stream routing',
  (it) => {
    // Capture every byte the CLI writes: the CLI's presenter writes help to
    // process.stdout and a usage error to process.stderr. We stub both stream
    // writers AND console.* so nothing leaks to the real terminal.
    const written = useCapturedStdio();
    const tempDirs = useTempDirs();
    let platformStorageRoot = '';

    beforeEach(async () => {
      platformStorageRoot = await makeTempDir('texra-cli-root-', tempDirs);
      vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
        written.stdout += `${args.join(' ')}\n`;
      });
      vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
        written.stderr += `${args.join(' ')}\n`;
      });
    });

    afterEach(() => vi.restoreAllMocks());

    // A host over the test's temp storage, and the process session over its
    // roots' own store, as the CLI's entry would open it.
    it.layer(
      FakeHost.layer(() =>
        createFakeHost({
          workspaceRoot: process.cwd(),
          storageRoot: platformStorageRoot,
        }),
      ),
      { buildPerTest: true },
    )((it) => {
      it.layer(TestSession.layer(undefined, { persistent: true }))((it) => {
        it.effect(
          'routes usage text to stderr (not stdout) on a usage error',
          () =>
            Effect.gen(function* () {
              // Regression guard for the headless-parity contract: usage
              // shown because of an ERROR must not land on STDOUT, or it
              // pollutes `--output-format json|ndjson` (e.g. `texra run
              // ... | jq`). Mirrors the documented repro: a usage error
              // under --output-format json.
              const result = yield* Effect.promise(() =>
                runCli(['run', '--no-such-flag', '--output-format', 'json']),
              );
              expect(result.exitCode).toBe(2);
              expect(written.stdout).toBe('');
              // The help of the command named, then the error, both on stderr.
              expect(written.stderr).toContain('texra run [flags] [<program>]');
              expect(written.stderr).toMatch(
                /ERROR\n {2}Unrecognized flag: --no-such-flag in command texra run\n$/,
              );
            }),
        );
      });
    });
  },
);
