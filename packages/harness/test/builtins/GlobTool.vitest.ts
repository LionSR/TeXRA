import { mkdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { layer } from '@effect/vitest';
import { Effect, FileSystem, PlatformError } from 'effect';

import { expect, vi } from 'vitest';

import { outputOf } from '@test/support/toolResultFields';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import { withTempDirEffect } from '@test/support/tempDirs';
import { FakeHost, SessionGraph } from '@test/support/testKernel';
import { GlobTool } from '@builtins/glob';
import type { PluginToolServices } from '@texra-ai/worldline/plugins';

/**
 * A glob run in which one match's `stat` fails: the tool's own failure policy
 * is what these cases exercise, and a match that stops being stat-able
 * between the walk and the stat cannot be staged on disk.
 */
const globWithFailedStat = (
  targetPath: string,
  tag: PlatformError.SystemErrorTag,
  input: { readonly pattern: string },
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const failure = PlatformError.systemError({
      _tag: tag,
      module: 'FileSystem',
      method: 'stat',
      pathOrDescriptor: targetPath,
      description: 'match is gone',
    });
    return yield* GlobTool.call(input).pipe(
      Effect.provideService(FileSystem.FileSystem, {
        ...fs,
        stat: (candidate: string) =>
          candidate === targetPath ? Effect.fail(failure) : fs.stat(candidate),
      }),
    );
  });

function withGlobWorkspace(
  run: (
    workspaceRoot: string,
  ) => Effect.Effect<void, unknown, PluginToolServices | FakeHost>,
) {
  return withTempDirEffect('texra-glob-tool-', (workspaceRoot) =>
    Effect.gen(function* () {
      yield* Effect.promise(async () => {
        await writeFile(
          path.join(workspaceRoot, 'vanished.tex'),
          'vanished.tex',
        );
        // An ignored `dist/` an external search must not be matched against.
        await writeFile(path.join(workspaceRoot, '.gitignore'), 'dist/\n');
      });
      yield* run(workspaceRoot).pipe(Effect.provide(nativeToolTestLayer()));
    }).pipe(
      Effect.ensuring(Effect.sync(() => vi.restoreAllMocks())),
      Effect.provide(FakeHost.layer({ workspaceRoot })),
    ),
  );
}

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'GlobTool match metadata',
  (it) => {
    it.effect.each([{ fileName: 'vanished.tex', tag: 'NotFound' as const }])(
      'omits a match whose metadata lookup fails with $tag',
      ({ fileName, tag }) =>
        withGlobWorkspace((workspaceRoot) =>
          Effect.gen(function* () {
            const result = yield* globWithFailedStat(
              path.join(workspaceRoot, fileName),
              tag,
              { pattern: fileName },
            );

            expect(result).toMatchObject({ status: 'executed' });
            expect(outputOf(result)).toContain('(no matches)');
          }),
        ),
    );

    it.effect('lists files only, and nothing under `.git`', () =>
      withGlobWorkspace((workspaceRoot) =>
        Effect.gen(function* () {
          yield* Effect.promise(async () => {
            await mkdir(path.join(workspaceRoot, '.git'));
            await writeFile(path.join(workspaceRoot, '.git', 'HEAD'), 'ref');
            await mkdir(path.join(workspaceRoot, 'sections'));
          });
          const output = outputOf(yield* GlobTool.call({ pattern: '**/*' }));

          expect(output).toContain('vanished.tex');
          expect(output).not.toContain('.git/');
          expect(output).not.toContain('sections');
        }),
      ),
    );

    it.effect('rejects a pattern that leaves the search directory', () =>
      withGlobWorkspace(() =>
        Effect.gen(function* () {
          // An escaped or brace-expanded `..` is still a `..` segment.
          for (const pattern of ['../*', '\\.\\./*', '{a,../b}/*', '/**']) {
            const error = yield* Effect.flip(GlobTool.call({ pattern }));

            expect(error.message).toContain(
              'must stay under the search directory',
            );
          }
        }),
      ),
    );

    it.effect('rejects an extended group instead of matching nothing', () =>
      withGlobWorkspace(() =>
        Effect.gen(function* () {
          const error = yield* Effect.flip(
            GlobTool.call({ pattern: '*.@(tex|bib)' }),
          );

          expect(error.message).toContain('Write alternatives with braces');

          // In a bracket class `@(` is two characters a name may start with.
          const bracketed = yield* GlobTool.call({ pattern: '**/[@(v]*.tex' });
          expect(outputOf(bracketed)).toContain('vanished.tex');
          // A class between `@` and `(` keeps them apart.
          const apart = yield* GlobTool.call({
            pattern: '**/file@[a](test)*.tex',
          });
          expect(apart.status).toBe('executed');
        }),
      ),
    );

    it.effect(
      'does not pass unrestricted external paths to the workspace ignore matcher',
      () =>
        withGlobWorkspace(() =>
          withTempDirEffect('texra-glob-external-', (externalPath) =>
            Effect.gen(function* () {
              const externalDistPath = path.join(externalPath, 'dist');
              yield* Effect.promise(() => mkdir(externalDistPath));
              yield* Effect.promise(() =>
                writeFile(
                  path.join(externalDistPath, 'external.tex'),
                  'external',
                ),
              );
              const result = yield* GlobTool.call({
                pattern: '**/*.tex',
                path: externalPath,
              });

              expect(result).toMatchObject({ status: 'executed' });
              // An outside match keeps its absolute path, leading `/` included.
              expect(outputOf(result)).toContain(
                path
                  .join(externalDistPath, 'external.tex')
                  .replaceAll('\\', '/'),
              );
            }),
          ),
        ),
    );
  },
);
