/** A damaged record must leave its run in history with Resume blocked. A
 *  healthy run in the same listing must still be able to continue. */
import { DatabaseSync } from 'node:sqlite';

import { layer } from '@effect/vitest';
import { Context, Effect, Schema } from 'effect';
import { expect } from 'vitest';

import { Sessions } from '@texra-ai/worldline';
import { AgentConfigSchema, generateRunId } from '@texra-ai/worldline/schemas';
import { listRuns } from '@agent/storage/runListing';
import { SessionLog } from '@shared/session/runHistory';
import { runStart } from '@test/support/sessionRows';
import { seedRows } from '@test/support/sessionTestUtils';
import { persistentTestSession, storeFile } from '@test/support/storeFaults';
import { FakeHost, SessionGraph } from '@test/support/testKernel';

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'run listing',
  (it) => {
    it.layer(FakeHost.layer({}), { buildPerTest: true })((it) => {
      it.effect('lists a run with a row it cannot read as continuing', () =>
        Effect.gen(function* () {
          const { roots } = yield* FakeHost;
          const session = yield* persistentTestSession(roots);
          const broken = generateRunId();
          const healthy = generateRunId();
          const config = Schema.decodeUnknownSync(AgentConfigSchema)({
            label: 'assistant',
            model: 'openai/gpt-6.1-sol',
            instruction: 'Check the notes.',
            workingDirectory: roots.storage,
          });
          yield* seedRows(Context.get(session, SessionLog))([
            runStart(broken),
            { type: 'run.config', aggregateId: broken, config },
            {
              type: 'run.report',
              aggregateId: broken,
              delivery: {
                family: 'subagent',
                runId: broken,
                response: 'Checked.',
              },
            },
            runStart(healthy),
            { type: 'run.config', aggregateId: healthy, config },
          ]);
          yield* Sessions.use((sessions) => sessions.close(roots));
          // Break a private record row between opens. It is absent from the
          // displayed rows even on a healthy run.
          const db = new DatabaseSync(storeFile(roots.storage));
          try {
            db.exec("UPDATE event SET data = '{' WHERE type = 'run.report'");
          } finally {
            db.close();
          }

          const reopened = yield* persistentTestSession(roots);
          expect(
            yield* listRuns().pipe(Effect.provide(reopened)),
          ).toMatchObject([
            { id: healthy, continuation: { kind: 'continues' } },
            // The row is skipped; the run continues from the rest.
            { id: broken, continuation: { kind: 'continues' } },
          ]);
        }),
      );
    });
  },
);
