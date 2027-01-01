/**
 * What continues a run after a stop, over a real session and a scripted
 * provider.
 */
// Third-party imports
import { it } from '@effect/vitest';
import { Effect, Layer, type Scope } from 'effect';
import { expect } from 'vitest';

// Package imports
import { ModelFetch, type Session, Sessions } from '@texra-ai/worldline';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';

// Local imports
import {
  EXAMPLE_CLIENT,
  formatAnthropicSse,
  makeExampleWorkspace,
  type ScriptedTurn,
} from '../../example/_support';

/** `use` a session whose model answers each request from its body. */
const withModel = <A, E>(
  answer: (body: string, signal: AbortSignal) => Promise<ScriptedTurn>,
  use: (session: Session, model: string) => Effect.Effect<A, E, Scope.Scope>,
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
