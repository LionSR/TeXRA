/**
 * What continues a run after a stop, over a real session and a scripted
 * provider.
 */
// Third-party imports
import { it } from '@effect/vitest';
import { Effect, Layer, Schema, type Scope } from 'effect';
import { expect } from 'vitest';

// Package imports
import { ReasoningEffort } from '@texra-ai/llm';
import { ModelFetch, type LocalSession, Sessions } from '@texra-ai/worldline';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import { setReasoningLevel } from '@texra-ai/worldline/host';
import { defineTool, executed } from '@texra-ai/worldline/plugins';
import { runViewOf } from '@texra-ai/worldline/schemas';

// Local imports
import type { AppState } from '@shared/config/settings';
import {
  EXAMPLE_CLIENT,
  formatAnthropicSse,
  makeExampleWorkspace,
  type ScriptedTurn,
} from '../../example/_support';

/** `use` a session whose model answers each request from its body. */
const withModel = <A, E>(
  answer: (body: string, signal: AbortSignal) => Promise<ScriptedTurn>,
  use: (
    session: LocalSession,
    model: string,
  ) => Effect.Effect<A, E, Scope.Scope | AppState>,
) =>
  Effect.gen(function* () {
    const { platform, route } = yield* Effect.promise(() =>
      makeExampleWorkspace(),
    );
    let turn = 0;
    const fetchTurn: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      const reply = await answer(await request.text(), request.signal);
      return new Response(formatAnthropicSse(reply, turn++), {
        headers: { 'content-type': 'text/event-stream' },
      });
    };
    return yield* Effect.gen(function* () {
      const sessions = yield* Sessions;
      const session = yield* sessions.open(platform.roots, {
        persistent: true,
      });
      return yield* use(session, route.model);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        Sessions.layer({
          platform,
          plugins: harnessBuiltins,
          client: EXAMPLE_CLIENT,
        }).pipe(Layer.provideMerge(Layer.succeed(ModelFetch)(fetchTurn))),
      ),
    );
  });

const KILL_THEN_ASK = `
const { runId } = await tools.subagent({
  system: 'CHILD' + ' PROMPT', prompt: 'work', run_in_background: true,
});
const path = '/executions/' + runId;
await tools.executions({ action: 'kill', path });
await tools.executions({ action: 'send', path, message: 'ASKED AGAIN' });
return 'sent';`;

it.live('a run its launcher killed answers the launcher’s next message', () => {
  const answered = Promise.withResolvers<string>();
  return withModel(
    async (body, signal) => {
      if (body.includes('ANSWERED AGAIN')) {
        answered.resolve(body);
        return { text: 'done' };
      }
      if (body.includes('ASKED AGAIN') && body.includes('CHILD PROMPT'))
        return { text: 'ANSWERED AGAIN' };
      if (body.includes('CHILD PROMPT'))
        return new Promise((_, reject) =>
          signal.addEventListener('abort', () => reject(signal.reason)),
        );
      return body.includes('tool_result')
        ? { text: 'waiting' }
        : { toolCalls: [{ name: 'script', input: { code: KILL_THEN_ASK } }] };
    },
    (session, model) =>
      Effect.gen(function* () {
        yield* session.start({
          label: 'parent',
          system: 'Delegate.',
          tools: ['script', 'subagent', 'executions'],
          instruction: 'Go.',
          model,
          interactive: true,
        });
        expect(yield* Effect.promise(() => answered.promise)).toContain(
          'subagent-result',
        );
      }),
  );
});

// A message to a run at its cap once woke it, and the cap stopped it again,
// without end.
it.live('a run at its spend cap rejects a message and is not opened', () =>
  withModel(
    async () => ({ text: 'priced' }),
    (session, model) =>
      Effect.gen(function* () {
        const run = yield* session.start({
          label: 'capped',
          system: 'Answer.',
          tools: [],
          instruction: 'Go.',
          model,
          interactive: true,
          maxCostUsd: 0.0001,
        });
        expect((yield* run.result).outcome).toBe('cancelled');
        const rejected = yield* session
          .request({ kind: 'followUp.send', runId: run.runId, text: 'More.' })
          .pipe(Effect.flip);
        expect(rejected).toMatchObject({
          reason: expect.stringContaining('spend cap'),
        });
        const resumed = yield* session.resume(run.runId).pipe(Effect.flip);
        expect(resumed.message).toContain('spend cap');
        expect(
          runViewOf(session.view.current().listing, run.runId),
        ).toMatchObject({ activation: run.activation, queuedFollowUps: [] });
      }),
  ),
);

// The level saved for a model is the next task's. It once changed what a task
// already running on the model sent, as soon as it was stopped and continued.
it.live('a continued run keeps the effort it started at', () => {
  const sent: string[] = [];
  return withModel(
    async (body) => {
      if (body.includes('Go.'))
        sent.push(JSON.parse(body).output_config.effort);
      return { text: 'done' };
    },
    (session, model) =>
      Effect.gen(function* () {
        const run = yield* session.start({
          label: 'chat',
          system: 'Answer.',
          tools: [],
          instruction: 'Go.',
          model,
          interactive: true,
        });
        const { runId } = run;
        yield* session.view.rest(runId);
        yield* setReasoningLevel({
          modelName: model,
          level: ReasoningEffort.MAX,
        });
        yield* session.request({ kind: 'run.stop', runId });
        yield* run.result;
        yield* session.request({ kind: 'followUp.send', runId, text: 'More.' });
        yield* session.view.rest(runId);
        expect(new Set(sent)).toEqual(new Set(['medium']));
        expect(runViewOf(session.view.current().listing, runId)?.model).toBe(
          `${model}@medium`,
        );

        // Picked again, it takes the level saved by then.
        yield* session.request({ kind: 'run.model', runId, model });
        yield* session.request({ kind: 'followUp.send', runId, text: 'On.' });
        yield* session.view.rest(runId);
        expect(sent.at(-1)).toBe('max');
      }),
  );
});

// A message opens a stopped run with nobody passing its tools again. It once
// answered without them.
it.live('a continued run keeps the tools its client gave it', () => {
  const offered: string[][] = [];
  return withModel(
    async (body) => {
      if (body.includes('Go.'))
        offered.push(
          JSON.parse(body).tools.map(({ name }: { name: string }) => name),
        );
      return { text: 'done' };
    },
    (session, model) =>
      Effect.gen(function* () {
        const run = yield* session.start({
          label: 'chat',
          system: 'Answer.',
          tools: ['read_file'],
          runTools: [
            defineTool({
              name: 'lab_reading',
              description: 'Read the instrument.',
              schema: Schema.Struct({}),
              execute: () => Effect.succeed(executed('42')),
            }),
          ],
          instruction: 'Go.',
          model,
          interactive: true,
        });
        const { runId } = run;
        yield* session.view.rest(runId);
        yield* session.request({ kind: 'run.stop', runId });
        yield* run.result;
        yield* session.request({ kind: 'followUp.send', runId, text: 'More.' });
        yield* session.view.rest(runId);
        expect(offered.at(-1)).toContain('lab_reading');
        expect(offered.at(-1)).toEqual(offered[0]);
      }),
  );
});
