/** A damaged record must leave its run in history with Resume blocked. A
 *  healthy run in the same listing must still be able to continue. */
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

import { layer } from '@effect/vitest';
import { Context, Effect } from 'effect';
import { expect } from 'vitest';

import { Sessions } from '@texra-ai/worldline';
import { generateRunId } from '@texra-ai/worldline/schemas';
import { listRuns } from '@agent/storage/runListing';
import { SessionLog } from '@shared/session/runHistory';
import { runStart } from '@test/support/sessionRows';
import { seedRows } from '@test/support/sessionTestUtils';
import {
  persistentTestSession,
  validationConfig,
  validationHost,
} from '@test/support/storeFaults';
import { FakeHost, SessionGraph } from '@test/support/testKernel';

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'run listing',
  (it) => {
    it.layer(validationHost('texra-listing-'), { buildPerTest: true })((it) => {
      it.effect('keeps a run whose record cannot be read, with the cause', () =>
        Effect.gen(function* () {
          const { roots } = yield* FakeHost;
          const session = yield* persistentTestSession(roots);
          const broken = generateRunId();
          const healthy = generateRunId();
          const config = validationConfig({
            label: 'assistant',
            instruction: 'Check the notes.',
            workingDirectory: roots.storage,
          });
          yield* seedRows(Context.get(session, SessionLog))([
            runStart(broken),
            { type: 'run.config', aggregateId: broken, config },
            { type: 'followup.closed', aggregateId: broken },
            runStart(healthy),
            { type: 'run.config', aggregateId: healthy, config },
          ]);
          yield* Sessions.use((sessions) => sessions.close(roots));
          // Break a private record row between opens. It is absent from the
          // displayed rows even on a healthy run.
          const db = new DatabaseSync(
            join(roots.storage, 'texra.project-v1.db'),
          );
          try {
            db.exec(
              "UPDATE event SET data = '{' WHERE type = 'followup.closed'",
            );
          } finally {
            db.close();
          }

          const reopened = yield* persistentTestSession(roots);
          expect(
            yield* listRuns().pipe(Effect.provide(reopened)),
          ).toMatchObject([
            { id: healthy, continuation: { kind: 'continues' } },
            {
              id: broken,
              continuation: {
                kind: 'blocked',
                cause: expect.stringContaining('followup.closed'),
              },
            },
          ]);
        }),
      );
    });
  },
);
