import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { layer } from '@effect/vitest';
import { Effect, Context, Schema } from 'effect';
import { expect } from 'vitest';

import { Sessions } from '@texra-ai/worldline';
import {
  AgentConfigSchema,
  APPROVAL_POLICY_SETTING,
  generateRunId,
} from '@texra-ai/worldline/schemas';
import {
  JsonConfigProvider,
  JsonStore,
  nodeFileServices,
} from '@texra-ai/worldline/node';
import { openedRun, RunRegistry } from '@agent/runtime/runRegistry';
import { SessionRoots } from '@platform/workspaceRoots';
import { Approvals } from '@shared/session/runHistory';
import { configRow } from '@shared/session/runFacts';
import { runStart } from '@test/support/sessionRows';
import { publishTestRows } from '@test/support/sessionTestUtils';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
  sessionHandleOf,
  TestSession,
} from '@test/support/testKernel';
import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'Context.Context<SessionServices>',
  (it) => {
    it.effect(
      "follows the project's persisted policy, which a reconnecting window cannot replace",
      () =>
        Effect.gen(function* () {
          // The service's config stores follow the user's local config file;
          // window B's settings view writes that file through its own store.
          const file = path.join(
            mkdtempSync(path.join(tmpdir(), 'policy-')),
            'c.json',
          );
          const service = yield* JsonStore.open(file);
          const windowB = yield* JsonStore.open(file);
          // The file holds the key as stored, under the catalog's namespace.
          const STORED_POLICY_KEY = `${TEXRA_SETTINGS.catalog.namespace}.${APPROVAL_POLICY_SETTING.key}`;
          const config = new JsonConfigProvider({
            workspace: yield* JsonStore.open(`${file}.workspace`),
            global: yield* JsonStore.open(`${file}.global`),
            local: service,
            catalog: TEXRA_SETTINGS.catalog,
          });
          yield* windowB.set(STORED_POLICY_KEY, 'yolo');
          const roots = { ...(yield* FakeHost).roots, config };
          const before = yield* Effect.flatMap(
            TestSession.open({
              ...roots,
              storage: `${roots.storage}/policy-before`,
            }),
            sessionHandleOf,
          );
          expect(Context.get(before, Approvals).policy()).toBe('yolo');
          // Window B sets Ask; the service restarts (a fresh session over the
          // same file) while window A still shows Auto-approve. A window has
          // no door to tell the service a policy, so A's reconnect changes
          // nothing: both sessions answer with the file's value.
          yield* windowB.set(STORED_POLICY_KEY, 'ask');
          expect(Context.get(before, Approvals).policy()).toBe('ask');
          const after = yield* Effect.flatMap(
            TestSession.open({
              ...roots,
              storage: `${roots.storage}/policy-after`,
            }),
            sessionHandleOf,
          );
          expect(Context.get(after, Approvals).policy()).toBe('ask');
        }).pipe(Effect.provide(nodeFileServices)),
    );

    it.effect(
      'refuses a switch of an idle conversation to a model its stored backend cannot carry',
      () =>
        Effect.gen(function* () {
          const roots = (yield* FakeHost).roots;
          const session = yield* TestSession.open({
            ...roots,
            storage: `${roots.storage}/idle-switch`,
          });
          const runId = generateRunId();
          const config = Schema.decodeUnknownSync(AgentConfigSchema)({
            label: 'chat',
            model: 'anthropic/claude-sonnet-5-6',
            instruction: 'Outline the proof.',
          });
          yield* publishTestRows(yield* sessionHandleOf(session), [
            runStart(runId, { takesFollowUps: true }),
            configRow(runId, config, {
              modelId: config.model,
              backend: 'anthropic',
            }),
          ]);
          const refusal = yield* session
            .request({ kind: 'run.model', runId, model: 'openai/gpt-6.2-sol' })
            .pipe(Effect.flip);
          expect(refusal.message).toContain('different conversation format');
          // A picker asks first, and hears the same sentence.
          const { refused } = yield* session.request({
            kind: 'run.modelCheck',
            runId,
            models: ['openai/gpt-6.2-sol', 'anthropic/claude-opus-5-6'],
          });
          expect(refused).toEqual({ 'openai/gpt-6.2-sol': refusal.message });
        }),
    );

    it.effect('refuses run work once the session has closed', () =>
      Effect.gen(function* () {
        const session = yield* isolatedTestSession();
        yield* (yield* Sessions).close(Context.get(session, SessionRoots));
        const refusal = yield* Context.get(session, RunRegistry)
          .start(
            generateRunId(),
            Effect.succeed(openedRun(undefined, Effect.never, (exit) => exit)),
          )
          .pipe(Effect.flip);
        expect(refusal.message).toBe(
          'Cannot register run work after session disposal.',
        );
      }),
    );
  },
);
