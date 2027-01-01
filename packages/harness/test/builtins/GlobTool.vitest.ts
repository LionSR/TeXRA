import { layer } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { expect } from 'vitest';

import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import { FakeHost, SessionGraph } from '@test/support/testKernel';
import { GlobTool } from '@builtins/glob';

layer(SessionGraph.hosted, { excludeTestServices: true })('GlobTool', (it) => {
  it.effect('rejects a pattern that leaves the search directory', () =>
    Effect.gen(function* () {
      // An escaped or brace-expanded `..` is still a `..` segment.
      for (const pattern of ['../*', '\\.\\./*', '{a,../b}/*', '/**']) {
        const error = yield* Effect.flip(GlobTool.call({ pattern }));

        expect(error.message).toContain('must stay under the search directory');
      }
    }).pipe(
      Effect.provide(
        Layer.provideMerge(nativeToolTestLayer(), FakeHost.layer()),
      ),
    ),
  );
});
