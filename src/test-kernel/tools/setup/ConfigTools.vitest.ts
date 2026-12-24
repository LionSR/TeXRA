// Node imports
import { strict as assert } from 'node:assert';

// Third-party imports
import { layer } from '@effect/vitest';
import { Effect } from 'effect';
import { expect } from 'vitest';

// Local imports
import { guardedToolCall, readCallInput } from '@agent/runtime/loop/toolGuard';
import { createFakeHost } from '@test/support/fakeHost';
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { isolatedTestSession, SessionGraph } from '@test/support/testKernel';
import { TEXRA_APP } from '@test/support/texraApp';
import {
  autoDecideRequests,
  createRecordingHost,
} from '@test/agent/progressTestUtils';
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

// Live clock: a real request is opened and answered on the session's log.
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'ConfigTools — update_config approval',
  (it) => {
    // `requiresApproval: true` means the run loop asks before the body runs.
    // Failure modes: the body writes with no request at all (the tool only
    // declared approval), the body writes although the request was rejected,
    // or the call is asked about twice.
    it.effect('asks before writing, and a rejected call writes nothing', () =>
      Effect.gen(function* () {
        const project = createFakeHost({
          config: { maxImageDimension: 200 },
        });
        const session = yield* isolatedTestSession(
          createRecordingHost().interactions,
        );
        const runId = yield* publishTestRunStart(session);
        const requests = yield* autoDecideRequests(session, () => ({
          action: 'reject',
        }));

        const result = yield* guardedToolCall(
          UpdateConfigTool,
          readCallInput(UpdateConfigTool.definition, {
            key: 'texra.maxImageDimension',
            value: 500,
            target: 'user',
          }),
        ).pipe(
          Effect.provide(
            nativeToolTestLayer({
              roots: project.roots,
              run: { session, runId },
            }),
          ),
        );

        expect(requests.opened.map(({ payload }) => payload)).toEqual([
          {
            kind: 'toolCall',
            data: {
              tool: 'update_config',
              input: {
                key: 'texra.maxImageDimension',
                value: 500,
                target: 'user',
              },
            },
          },
        ]);
        expect(result.status).toBe('error');
        expect(project.roots.config.get('maxImageDimension')).toBe(200);
      }),
    );
  },
);
