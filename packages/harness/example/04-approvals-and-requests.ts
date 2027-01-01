/**
 * Example 04 — Requests to a person (`Session.attach`) and runtime commands
 * (`Session.request`).
 *
 * 1. Defines a tool that asks a person before it acts (`askUser`).
 * 2. Attaches a `SessionHost` (`session.attach({ approve })`) that answers
 *    that question, which a script's call asks (the model is sent `script`
 *    alone), and rejects any other request.
 * 3. Starts an `interactive: true` run, waits for its first turn to end
 *    (`session.view.rest`), sends a follow-up via
 *    `session.request({ kind: 'followUp.send' })`, waits for its answer
 *    (`rest` again), and stops the interactive run via
 *    `session.request({ kind: 'run.stop' })`, after which its `result` is
 *    the `cancelled` end it stored.
 */
import { Effect, Layer, Schema } from 'effect';
import { Sessions } from '@texra-ai/worldline';
import { harnessBuiltins } from '@texra-ai/worldline/builtins';
import {
  definePlugin,
  executed,
  defineTool,
  ToolContext,
  ToolError,
} from '@texra-ai/worldline/plugins';
import { runViewOf, type PendingRequest } from '@texra-ai/worldline/schemas';

import { EXAMPLE_CLIENT, makeExampleWorkspace } from './_support.ts';

const publishPreprintTool = defineTool({
  name: 'publish_preprint',
  description: 'Stage a preprint archive for submission.',
  lane: 'barrier',
  // Its body asks, so a plugin hook that asks about the call is not a second
  // question.
  asksInBody: true,
  schema: Schema.Struct({
    target: Schema.String.annotate({ description: 'Archive target name.' }),
  }),
  execute: Effect.fn('publish_preprint')(function* ({ target }) {
    const { askUser } = yield* ToolContext;
    const question = `Stage the preprint for ${target}?`;
    const decision = yield* askUser({
      questions: [
        {
          question,
          options: [{ label: 'Stage it' }, { label: 'Not yet' }],
          multiSelect: false,
          allowFreeText: false,
        },
      ],
    });
    if (
      decision.action !== 'submit' ||
      decision.answers[question] !== 'Stage it'
    )
      return yield* new ToolError(`Nobody agreed to stage it for ${target}.`);
    return executed(
      JSON.stringify({ target, staged: true }),
      `Staged preprint for ${target}`,
    );
  }),
});

const preprintPlugin = definePlugin({
  id: 'preprint-tools',
  tools: [publishPreprintTool],
});

const { platform, route } = await makeExampleWorkspace([
  {
    toolCalls: [
      {
        id: 'call_pub_1',
        name: 'script',
        input: {
          code: "return await tools.publish_preprint({ target: 'arXiv' });",
        },
      },
    ],
  },
  { text: 'Preprint staged for arXiv.' },
  { text: 'Tagged release v1.' },
]);

const program = Effect.gen(function* () {
  const sessions = yield* Sessions;
  const session = yield* sessions.open(platform.roots);

  const answeredRequests: string[] = [];
  yield* session.attach({
    approve: ({ requestId, payload }: PendingRequest) =>
      Effect.sync(() => {
        if (payload.kind !== 'userQuestion')
          return { action: 'reject' as const };
        answeredRequests.push(requestId);
        const { questions } = payload.data;
        console.log(
          `[04] answering requestId=${requestId} questions=${JSON.stringify(questions.map(({ question }) => question))}`,
        );
        return {
          action: 'submit' as const,
          answers: Object.fromEntries(
            questions.map(({ question, options }) => [
              question,
              options[0]?.label ?? '',
            ]),
          ),
        };
      }),
  });

  const run = yield* session.start({
    label: 'release_manager',
    system: 'Stage the preprint when asked.',
    tools: ['publish_preprint'],
    instruction: 'Stage the manuscript for arXiv.',
    model: route.model,
    interactive: true,
  });

  // Wait for the first turn to end: the run then waits for user input.
  const first = yield* session.view.rest(run.runId);
  console.log(`[04] turn ${first?.turn} status=${first?.standing.kind}`);

  // Send a follow-up: the live run reads it at once.
  const followUpOutcome = yield* session.request({
    kind: 'followUp.send',
    runId: run.runId,
    text: 'Tag release v1.',
  });
  console.log(`[04] followUp ${followUpOutcome.status}`);

  // Wait for the answer: the run rests again once it has read the message
  // and its turn has ended.
  const answered = yield* session.view.rest(run.runId);
  console.log(`[04] followUp answered by turn ${answered?.turn}`);

  // Stop the interactive run cleanly; `run.stop` awaits settlement
  yield* session.request({
    kind: 'run.stop',
    runId: run.runId,
    reason: 'user',
  });
  const finalStatus = runViewOf(session.view.current().listing, run.runId)
    ?.standing.kind;
  // A stopped run has ended: its result is its `cancelled` end.
  const { outcome } = yield* run.result;
  if (outcome !== 'cancelled') {
    throw new Error(
      `Expected the stopped run to end cancelled, got ${outcome}`,
    );
  }
  console.log(
    `[04] stopped: outcome=${outcome} status=${finalStatus} answered=${answeredRequests.length}`,
  );
}).pipe(
  Effect.scoped,
  Effect.provide(
    Sessions.layer({
      platform,
      plugins: [...harnessBuiltins, preprintPlugin],
      client: EXAMPLE_CLIENT,
    }).pipe(Layer.provideMerge(route.transport)),
  ),
);

await Effect.runPromise(program);
