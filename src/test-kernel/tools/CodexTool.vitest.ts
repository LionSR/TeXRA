// One Codex invocation can continue a goal for several turns. A completed
// turn's usage must survive the next turn, and its answer must not become
// part of the final reply delivered to the parent.

// Standard library imports
import { writeFileSync } from 'node:fs';

// Third-party imports
import { layer } from '@effect/vitest';
import { Cache, Context, Effect, Layer, Schema } from 'effect';
import { expect } from 'vitest';

// Local imports - agent CLI and session
import { RunRegistry } from '@agent/runtime/runRegistry';
import { readRunReport } from '@agent/storage/runOwnership';
import { RunIdSchema } from '@shared/schemas';
import { SessionLog } from '@shared/session/runHistory';
import { CodexThreads } from '@texra/tools/agentCli/agentCliSessionStores';
import { codexCli } from '@texra/tools/agentCli/codex';
import { codexRouteEffortsLayer } from '@texra/tools/agentCli/codexConfig';
import {
  CliBinaries,
  type findCliBinary,
} from '@texra/tools/agentCli/vendorPackages';

// Local imports - fixtures
import {
  callTool,
  nativeToolTestLayer,
} from '@test/support/nativeToolTestLayer';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { persistentTestSession } from '@test/support/storeFaults';
import { FakeHost, SessionGraph } from '@test/support/testKernel';

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'codex tool',
  (it) => {
    it.effect.skipIf(process.platform === 'win32')(
      'reports the last answer and charges each completed turn once',
      () =>
        Effect.gen(function* () {
          // The SDK drives a real process. Override discovery so even a bundled
          // or globally installed Codex cannot take this call.
          const binary = (yield* FakeHost).path('codex');
          writeFileSync(
            binary,
            `#!/bin/sh
if [ "$1" = debug ]; then echo '{"models":[]}'; exit 0; fi
[ "$1" = exec ] || exit 2
cat >/dev/null
cat <<'EOF'
{"type":"thread.started","thread_id":"goal-thread"}
{"type":"turn.started"}
{"type":"item.completed","item":{"id":"a","type":"agent_message","text":"Working."}}
{"type":"turn.completed","usage":{"input_tokens":10,"cached_input_tokens":2,"output_tokens":4}}
{"type":"turn.started"}
{"type":"item.completed","item":{"id":"b","type":"agent_message","text":"Done."}}
{"type":"turn.completed","usage":{"input_tokens":17,"cached_input_tokens":3,"output_tokens":5}}
EOF
`,
            { mode: 0o755 },
          );
          const binaries = yield* Cache.make<
            Parameters<typeof findCliBinary>[0],
            string | undefined
          >({
            capacity: 1,
            lookup: () => Effect.succeed(binary),
          });
          const session = yield* persistentTestSession();
          const parent = yield* publishTestRunStart(session);
          const result = yield* callTool(codexCli.tool, {
            prompt: 'Finish the task.',
          }).pipe(
            Effect.provideService(CliBinaries, binaries),
            Effect.provideService(CodexThreads, () => Effect.undefined),
            Effect.provide(
              Layer.merge(
                codexRouteEffortsLayer,
                nativeToolTestLayer({ run: { session, runId: parent } }),
              ),
            ),
          );
          const id = Schema.decodeUnknownSync(RunIdSchema)(
            /Run ID: ([\w-]+)/.exec(JSON.stringify(result))?.[1],
          );
          yield* (
            Context.get(session, RunRegistry).get(id)?.drained ?? Effect.void
          );
          const log = Context.get(session, SessionLog);
          const report = yield* readRunReport(yield* log.facts(id)).pipe(
            Effect.provide(session),
          );
          expect(report).toContain('<usage input="27" output="9" />');
          expect(report).toContain('<response>Done.</response>');
          expect(yield* log.rows(id, ['usage'])).toMatchObject([
            {
              usage: { inputTokens: 10, outputTokens: 4, cachedInputTokens: 2 },
            },
            {
              usage: { inputTokens: 17, outputTokens: 5, cachedInputTokens: 3 },
            },
          ]);
        }),
    );
  },
);
