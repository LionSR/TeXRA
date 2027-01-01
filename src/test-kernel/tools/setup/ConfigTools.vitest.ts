// Node imports
import { strict as assert } from 'node:assert';

// Third-party imports
import { layer } from '@effect/vitest';
import { Effect } from 'effect';

// Local imports
import { createFakeHost } from '@test/support/fakeHost';
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import { SessionGraph } from '@test/support/testKernel';
import { TEXRA_APP } from '@test/support/texraApp';
import { UpdateConfigTool } from '@texra/tools/setup/ConfigTools';

layer(SessionGraph.hosted)('ConfigTools — update_config allowlist', (it) => {
  it.effect('rejects a non-allowlisted key without writing', () =>
    Effect.gen(function* () {
      // TeXRA's catalog: the allowlisted keys are its rows.
      const { roots } = createFakeHost({ app: TEXRA_APP });

      const update = (key: string, value: unknown) =>
        callTool(UpdateConfigTool, { key, value, target: 'user' }).pipe(
          Effect.provide(nativeToolTestLayer({ roots })),
        );

      const key = 'texra.model.useGoogleInteractionsServerState';
      const rejected = yield* Effect.flip(update(key, true));

      // Rejected by the allowlist itself: the key fails the input's key
      // literals, not some other step of the call.
      assert.match(
        rejected.message,
        /^Expected "texra\.bib\.defaultPath" \| [^\n]*\n {2}at \["key"\]$/,
      );
      assert.equal(
        roots.config.get(key.slice('texra.'.length)),
        undefined,
        'must not write rejected settings',
      );

      // Control: an allowlisted key on the same layer is written.
      const allowed = yield* update('texra.maxImageDimension', 500);
      assert.equal(allowed.status, 'executed');
      assert.equal(roots.config.get('maxImageDimension'), 500);
    }),
  );
});
