import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';

import { it } from '@effect/vitest';
import { Context, Effect, Layer } from 'effect';
import { describe, expect } from 'vitest';

import { latexdiff } from '@texra/latex/latexdiff';
import { MemoryStateStore } from '@platform/defaults/memoryState';
import { scriptedSpawnerLayer } from '@test/support/childProcessTestLayer';
import { nodePlatformLayer } from '@test/support/fsTestUtils';
import { makeTempDir, useTempDirs } from '@test/support/tempDirs';
import { FakeHost } from '@test/support/testKernel';
import { TEXRA_APP } from '@test/support/texraApp';

const document = (body: string) =>
  `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;

const stage = async (directory: string, name: string, body: string) => {
  const absolutePath = path.join(directory, name);
  const content = document(body);
  await writeFile(absolutePath, content);
  return { absolutePath, content };
};

describe('latexdiff shadow output', () => {
  const tempDirs = useTempDirs();

  // #13191: a failed diff's message is written verbatim into the run
  // transcript, so latexdiff's stderr is scrubbed where it enters.
  it.effect('scrubs secrets from a failed diff message', () =>
    Effect.gen(function* () {
      const tempDir = yield* Effect.promise(() =>
        makeTempDir('texra-latexdiff-secret-', tempDirs),
      );
      const sourceDir = path.join(tempDir, 'workspace');
      const storageRoot = path.join(tempDir, 'storage');
      const [base, revised] = yield* Effect.promise(async () => {
        await mkdir(sourceDir, { recursive: true });
        return [
          await stage(sourceDir, 'base.tex', 'old'),
          await stage(sourceDir, 'revised.tex', 'new'),
        ] as const;
      });
      const { roots } = Context.get(
        yield* Layer.build(
          FakeHost.layer(
            {
              app: TEXRA_APP,
              workspaceRoot: sourceDir,
              storageRoot,
            },
            {
              globalState: new MemoryStateStore(),
              workspaceState: new MemoryStateStore(),
            },
          ),
        ),
        FakeHost,
      );
      const tool = scriptedSpawnerLayer(() => ({
        stderr:
          'OPENAI_API_KEY=sk-abcdefghijklmnop1234 Authorization: Bearer tok.en-123',
        exitCode: 1,
      }));

      const error = yield* Effect.flip(
        latexdiff(
          base,
          revised,
          roots,
          path.join(tempDir, 'executions', 'run-1', 'diff', 'revised_diff.tex'),
        ).pipe(Effect.provide(tool.layer)),
      );

      // The failure must come from the scrubbed subprocess path, not an
      // earlier input guard.
      expect(error.message).toContain('latexdiff exited with code 1');
      expect(error.message).not.toContain('sk-abcdefghijklmnop1234');
      expect(error.message).not.toContain('tok.en-123');
    }).pipe(Effect.provide(nodePlatformLayer)),
  );

  // The cleanup wrote `$1_0$` for a cut-out `'_0)` (`$$` in a replacement
  // string is a dollar sign), and restored a `\bibliography` the edited
  // document had commented out after text on its line.
  it.effect('keeps primes and restores the bibliography in use', () =>
    Effect.gen(function* () {
      const tempDir = yield* Effect.promise(() =>
        makeTempDir('texra-latexdiff-cleanup-', tempDirs),
      );
      const sourceDir = path.join(tempDir, 'workspace');
      const [base, revised] = yield* Effect.promise(async () => {
        await mkdir(sourceDir, { recursive: true });
        return [
          await stage(sourceDir, 'base.tex', 'old'),
          await stage(
            sourceDir,
            'revised.tex',
            'See refs. % \\bibliography{old}\n\\bibliography{refs}',
          ),
        ] as const;
      });
      const { roots } = Context.get(
        yield* Layer.build(
          FakeHost.layer(
            {
              app: TEXRA_APP,
              workspaceRoot: sourceDir,
              storageRoot: path.join(tempDir, 'storage'),
            },
            {
              globalState: new MemoryStateStore(),
              workspaceState: new MemoryStateStore(),
            },
          ),
        ),
        FakeHost,
      );
      const tool = scriptedSpawnerLayer(() => ({
        stdout: document(
          "\\DIFdel{'_0)}%DIFDELCMD\n\\begin{thebibliography}{9}\n\\bibitem{a} A.\n\\end{thebibliography}",
        ),
        exitCode: 0,
      }));
      const outputPath = path.join(tempDir, 'diff', 'revised_diff.tex');

      yield* latexdiff(base, revised, roots, outputPath).pipe(
        Effect.provide(tool.layer),
      );

      const diff = yield* Effect.promise(() => readFile(outputPath, 'utf8'));
      expect(diff).toContain("\\DIFdel{$'_0$}%DIFDELCMD");
      expect(diff).toContain('\\bibliography{refs}');
      expect(diff).not.toContain('\\bibliography{old}');
    }).pipe(Effect.provide(nodePlatformLayer)),
  );
});
