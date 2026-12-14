import { layer } from '@effect/vitest';
import { Context, Effect, Fiber, Stream } from 'effect';
import { assert, expect } from 'vitest';

import { apiKeySecretName } from '@texra-ai/llm';
import { selectAvailableDelegationModel } from '@agent/runtime/delegation/delegationAvailability';
import { decideDelegation } from '@agent/runtime/delegation/proposalFlow';
import { RunCall } from '@agent/runtime/RunCall';
import { decideRequest } from '@agent/runtime/requests';
import type { AgentProposalRequest } from '@shared/schemas';
import { SessionLog } from '@shared/session/runHistory';
import { ToolContext } from '@tools/core/ToolTypes';
import { nativeToolTestLayer } from '@test/support/nativeToolTestLayer';
import {
  publishTestRunStart,
  setTestApprovalPolicy,
} from '@test/support/sessionTestUtils';
import { withEnv } from '@test/support/testEnv';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';

layer(SessionGraph.hosted)('delegation model availability', (it) => {
  // Only an OpenAI key is stored, so a named Anthropic model cannot run: the
  // launch is refused, never silently swapped for a model that can. The
  // environment is the fake host's, which holds no key.
  it.effect(
    'rejects an explicitly requested model that is not currently available',
    () =>
      Effect.gen(function* () {
        const host = yield* FakeHost;
        yield* host.secrets.set(apiKeySecretName('openai'), 'sk-key');
        const failure = yield* Effect.flip(
          selectAvailableDelegationModel({
            requestedModel: 'anthropic/claude-opus-5-5',
            parentModel: 'anthropic/claude-sonnet-5-5',
            settings: host.roots,
          }),
        );

        expect(failure.message).toContain(
          'Model "anthropic/claude-opus-5-5" is not currently available for delegation',
        );
      }).pipe(withEnv({})),
  );

  // The parent's model is not runnable here, so the child takes the first
  // available model; the decision carries the notice the launch shows.
  it.effect("tells when the parent run's model falls back", () =>
    Effect.gen(function* () {
      const host = yield* FakeHost;
      yield* host.secrets.set(apiKeySecretName('openai'), 'sk-key');
      const selected = yield* selectAvailableDelegationModel({
        parentModel: 'anthropic/claude-sonnet-5-5',
        settings: host.roots,
      });

      expect(selected._tag).toBe('Fallback');
      expect(selected._tag === 'Fallback' && selected.notice).toContain(
        'Model "anthropic/claude-sonnet-5-5" is not available',
      );
    }).pipe(withEnv({})),
  );

  // The parent runs on a model the person never enabled (an embedder names
  // its run's model; the catalog curates others): the child keeps it, since
  // the parent's own run shows it can run, instead of falling back to a
  // model from the enabled list.
  it.effect("keeps the parent run's model when it is not an enabled one", () =>
    Effect.gen(function* () {
      const host = yield* FakeHost;
      yield* host.secrets.set(apiKeySecretName('openai'), 'sk-key');
      const selected = yield* selectAvailableDelegationModel({
        parentModel: 'openai/gpt-6.2-sol',
        settings: host.roots,
      });

      expect(selected).toMatchObject({
        _tag: 'Chosen',
        model: 'openai/gpt-6.2-sol',
        reason: 'parent-run',
      });
    }).pipe(withEnv({})),
  );
});

// Live clock: the session's publisher and readers run on real turns.
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'delegation decisions',
  (it) => {
    // A person who rejects a delegation a hook put to them leaves feedback;
    // the call's result carries it as the user's instruction, as a rejected
    // command, edit or plan does.
    it.effect("a rejected delegation carries the person's feedback", () =>
      Effect.gen(function* () {
        yield* setTestApprovalPolicy('ask');
        const session = yield* isolatedTestSession();
        const runId = yield* publishTestRunStart(session);
        const log = Context.get(session, SessionLog);
        const opened = yield* Effect.forkScoped(
          Stream.runHead(
            Stream.filter(
              log.tail(log.now()),
              (event) => event.type === 'request.opened',
            ),
          ),
        );
        const proposal: AgentProposalRequest = {
          task: false,
          label: 'review',
          system: '',
          tools: [],
          model: 'test-model',
          instruction: 'Review the draft.',
          inputFiles: [],
          contextFiles: [],
          mediaFiles: [],
        };
        const decided = yield* Effect.forkScoped(
          Effect.gen(function* () {
            const parent = {
              ...(yield* ToolContext),
              ...(yield* RunCall),
              hook: 'ask' as const,
            };
            return yield* decideDelegation(parent, proposal);
          }).pipe(
            Effect.provide(
              nativeToolTestLayer({ run: { runId, session, toolPolicy: {} } }),
            ),
          ),
        );
        const request = yield* Fiber.join(opened);
        assert(
          request._tag === 'Some' && request.value.type === 'request.opened',
        );
        yield* decideRequest(runId, request.value.requestId, {
          action: 'reject',
          feedback: 'Review the appendix first.',
        }).pipe(Effect.provideContext(session));

        expect(yield* Fiber.join(decided)).toMatchObject({
          status: 'error',
          userInstruction: 'Review the appendix first.',
        });
      }),
    );
  },
);
