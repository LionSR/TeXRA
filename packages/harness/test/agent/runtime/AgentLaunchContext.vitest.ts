import { runViewOf } from '@shared/session/sessionView';
import { layer } from '@effect/vitest';
import { Effect, Schema, Context } from 'effect';
import { expect } from 'vitest';
import {
  RunIdSchema,
  AgentConfigSchema,
  runBypasses,
} from '@texra-ai/worldline/schemas';
import { humanGrant } from '@agent/runtime/runGrants';

import { registerRun } from '@agent/storage/runLifecycle';
import {
  SessionLog,
  RunHistory,
  SessionViewAccess,
  Approvals,
} from '@shared/session/runHistory';
import { createTempDirPlatform } from '@test/support/tempDirPlatform';
import { useTempDirs } from '@test/support/tempDirs';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';

const EXECUTION_ID = Schema.decodeUnknownSync(RunIdSchema)('a00101');

const tempDirs = useTempDirs();

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'AgentLaunchContext',
  (it) => {
    it.layer(
      FakeHost.layer(() => createTempDirPlatform('texra-launch-', tempDirs)),
      { buildPerTest: true },
    )((it) => {
      it.effect("restores a resumed run's grants from its durable policy", () =>
        Effect.gen(function* () {
          // Failure modes: a resume in a new process forgets an
          // approve-for-session grant; its re-stamp overwrites the durable
          // grant with an empty snapshot.
          const session = yield* isolatedTestSession();
          const config = Schema.decodeUnknownSync(AgentConfigSchema)({
            label: 'chat',
            model: 'openai/gpt-6.2-sol',
          });
          yield* registerRun(EXECUTION_ID, config, {
            identity: { kind: 'agent', agent: 'chat' },
            takesFollowUps: false,
          }).pipe(Effect.provide(session));
          // A person approves edits for the session.
          yield* Context.get(session, Approvals).change(
            EXECUTION_ID,
            humanGrant(['toolEdit'], true),
          );
          yield* Context.get(session, SessionLog).drained;

          // A resume's activation, as its run's cell commits it.
          yield* Context.get(session, RunHistory).open(EXECUTION_ID, {
            activation: () => Effect.void,
          });

          const view = yield* Context.get(
            session,
            SessionViewAccess,
          ).reader.read([]);
          expect(runBypasses(view.listing, EXECUTION_ID)).toEqual({
            bash: false,
            toolEdit: true,
            superYolo: false,
          });
          expect(runViewOf(view.listing, EXECUTION_ID)?.grants).toEqual({
            own: { toolEdit: 'on' },
          });
        }),
      );
    });
  },
);
