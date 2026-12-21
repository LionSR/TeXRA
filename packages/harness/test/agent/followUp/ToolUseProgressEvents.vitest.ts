// Third-party imports
import { transcriptOf } from '@shared/session/sessionView';
import { layer } from '@effect/vitest';
import { Effect, Context, Schema, Stream } from 'effect';
import { assert, describe, expect } from 'vitest';
import { ModelError, type TurnRequest } from '@texra-ai/llm';

// Local imports
import {
  generateRunId,
  MESSAGE_TYPES,
  RUN_OUTCOME,
} from '@texra-ai/worldline/schemas';
import { TraceEmitter } from '@agent/trace/TraceEmitter';
import type { AgentEvent } from '@shared/session/agentEvent';
import { openToolUse, runToolUse } from '@agent/runtime/loop/runLoop';
import {
  RunHistory,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import type { TranscriptRow } from '@shared/transcript/transcriptRow';
import { ContextTool } from '@tools/codemode/ContextTool';
import {
  scriptedInvokerLayer,
  scriptedModel,
  startedRun,
  textTurn,
  toolCallTurn,
  toolUseLoopLayer,
  type ScriptedRunInit,
  type ScriptedAttempt,
} from '@test/support/scriptedRunLayers';
import { buildTestModelConfig } from '@test/support/modelConfigTestUtils';
import { publishTestRunStart } from '@test/support/sessionTestUtils';
import { captureLogEntries } from '@test/support/logSinkCapture';
import { isolatedTestSession, SessionGraph } from '@test/support/testKernel';

// ---------------------------------------------------------------------------
// The loop harness: the run's own services over a real session run history, with
// a scripted `Model` under the production invoker, which writes the rows, so the turn's own decisions — the blank-turn retry, the
// terminal-tool turn, the stage it opens and closes — run against the durable
// facts a live turn leaves behind.
// ---------------------------------------------------------------------------

interface LoopInit extends Omit<ScriptedRunInit, 'model'> {
  readonly script: readonly ScriptedAttempt[];
}

/** Run one scripted tool-use run to completion, with what it asked for,
 *  under `invoker` (the production invoker over the run's own binding). */
const runScript = Effect.fn('test.runScript')(function* (
  init: LoopInit,
  invoker: typeof scriptedInvokerLayer = scriptedInvokerLayer,
) {
  const { model, attempts } = scriptedModel(init.script);
  const result = yield* Effect.flatMap(openToolUse(), runToolUse).pipe(
    Effect.provide(
      toolUseLoopLayer({ stopAfterCycle: true, ...init, model }, invoker),
    ),
  );
  const state = yield* Context.get(init.session, RunHistory)
    .load(init.runId)
    .pipe(Effect.orDie);
  return { result, attempts, state };
});

const quietSession = () => isolatedTestSession({ emit: () => {} });

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'tool-use progress events',
  (it) => {
    describe('the tool-use turn', () => {
      // Failure mode: a script run (a background script) launched with media on
      // a vision model opened with no user message, since its launch left
      // the echo to a loop branch the script path never reached.
      it.effect(
        'opens a script run launched with media with its instruction',
        () =>
          Effect.gen(function* () {
            const session = yield* quietSession();
            const runId = yield* startedRun(session);
            const events: AgentEvent[] = [];
            yield* openToolUse().pipe(
              Effect.provide(
                toolUseLoopLayer({
                  runId,
                  session,
                  model: scriptedModel([]).model,
                  logger: new TraceEmitter((event) => events.push(event)),
                  mediaFiles: ['figure.png'],
                  scriptCall: {
                    code: 'return 1;',
                    title: 'draft',
                    tools: [],
                    kind: 'background',
                  },
                }),
              ),
            );
            expect(
              events.filter(
                (event) =>
                  event.type === 'log' &&
                  event.messageType === MESSAGE_TYPES.USER_MESSAGE,
              ),
            ).toMatchObject([{ message: 'Do the thing.' }]);
          }),
      );

      it.effect(
        'keeps the text of an earlier turn when a later model turn fails',
        () =>
          Effect.gen(function* () {
            // A failed run still reports what the model had said: the text
            // that accompanied the tool calls is the run's response, beside
            // the error.
            const session = yield* quietSession();

            const { result } = yield* runScript({
              runId: yield* startedRun(session),
              session,
              tools: {
                probe: {
                  definition: { name: 'probe', description: '' },
                  call: () =>
                    Effect.succeed({
                      status: 'executed' as const,
                      output: 'done',
                    }),
                },
              },
              script: [
                toolCallTurn(
                  [{ id: 'call-1', name: 'probe' }],
                  'I checked the tool.',
                ),
                new ModelError({
                  kind: 'invalid-request',
                  message: 'Later provider failure',
                }),
              ],
            });

            expect(result).toMatchObject({
              outcome: RUN_OUTCOME.FAILED,
              output: { response: 'I checked the tool.' },
              failure: {
                kind: 'model',
                failure: { message: 'Later provider failure' },
              },
            });
          }),
      );

      // Failure mode (#14259): a request the model's window could not hold
      // failed the run; the history is compacted once and the request sent
      // again.
      it.effect('compacts and asks again after the window overflowed', () =>
        Effect.gen(function* () {
          const session = yield* quietSession();
          const runId = yield* startedRun(session);
          const { result } = yield* runScript({
            runId,
            session,
            tools: {
              probe: {
                definition: { name: 'probe', description: '' },
                call: () =>
                  Effect.succeed({
                    status: 'executed' as const,
                    output: 'done',
                  }),
              },
            },
            script: [
              toolCallTurn([{ id: 'call-1', name: 'probe' }], 'Checking.'),
              new ModelError({
                kind: 'context-overflow',
                message:
                  "Input is 300000 tokens, which exceeds the model's context window of 200000 tokens.",
              }),
              textTurn('The user asked for a check; the probe ran.'),
              textTurn('The check passed.'),
            ],
          });
          expect(result).toMatchObject({
            outcome: RUN_OUTCOME.COMPLETED,
            output: { response: 'The check passed.' },
          });
          const edits = yield* Context.get(session, SessionLog).rows(runId, [
            'context.edit',
          ]);
          expect(edits).toMatchObject([
            { type: 'context.edit', payload: { trigger: 'overflow' } },
          ]);
        }),
      );

      // A provider can finish normally with a refusal part after some text.
      // Treating it as a summary discarded the request and retried on that text.
      it.effect(
        'keeps the original conversation when the summary is refused',
        () =>
          Effect.gen(function* () {
            const session = yield* quietSession();
            const { result, state } = yield* runScript({
              runId: yield* startedRun(session),
              session,
              tools: { context: ContextTool },
              script: [
                toolCallTurn([
                  { id: 'check', name: 'context', input: { action: 'view' } },
                ]),
                new ModelError({
                  kind: 'context-overflow',
                  message: 'No room',
                }),
                {
                  ...textTurn(''),
                  content: [
                    {
                      kind: 'message',
                      content: [
                        { kind: 'text', text: 'I checked.' },
                        { kind: 'refusal', text: 'I cannot summarize.' },
                      ],
                    },
                  ],
                },
                textTurn('Retried.'),
              ],
            });
            expect(result.outcome).toBe(RUN_OUTCOME.FAILED);
            expect(state?.messages.map(({ role }) => role)).toEqual([
              'user',
              'assistant',
              'tool',
            ]);
          }),
      );

      it.effect(
        'a threshold summary keeps earlier summaries and the newest messages',
        () =>
          Effect.gen(function* () {
            const session = yield* quietSession();
            const runId = yield* startedRun(session);
            // Each result is about 20k tokens of the 200k window: the
            // threshold (150k) is passed after eight of them, and the tail
            // it leaves (50k) holds two.
            const probe = {
              definition: { name: 'probe', description: '' },
              call: () =>
                Effect.succeed({
                  status: 'executed' as const,
                  output: 'x'.repeat(80_000),
                }),
            };
            const probes = (from: number, to: number) =>
              Array.from({ length: to - from + 1 }, (_, i) =>
                toolCallTurn([{ id: `call-${from + i}`, name: 'probe' }]),
              );
            const { result, state } = yield* runScript({
              runId,
              session,
              tools: { probe },
              script: [
                ...probes(1, 8),
                textTurn('First summary.'),
                ...probes(9, 14),
                textTurn('Second summary.'),
                textTurn('Done.'),
              ],
            });
            expect(result).toMatchObject({
              outcome: RUN_OUTCOME.COMPLETED,
              output: { response: 'Done.' },
            });
            const edits = yield* Context.get(session, SessionLog).rows(runId, [
              'context.edit',
            ]);
            // The first replaces the task and six exchanges; the second
            // starts after the first's summary.
            expect(edits).toMatchObject([
              {
                payload: {
                  trigger: 'context-limit',
                  range: { from: 0, to: 13 },
                },
              },
              {
                payload: {
                  trigger: 'context-limit',
                  range: { from: 1, to: 13 },
                },
              },
            ]);
            assert(state !== null);
            expect(
              state.messages.map((message) =>
                message.role === 'user'
                  ? message.content.flatMap((part) =>
                      part.kind === 'text' ? [part.text] : [],
                    )
                  : message.role,
              ),
            ).toEqual([
              ['[Previous conversation summary]\n\nFirst summary.'],
              ['[Previous conversation summary]\n\nSecond summary.'],
              'assistant',
              'tool',
              'assistant',
              'tool',
              'assistant',
            ]);
          }),
      );

      // Failure mode: a threshold summary near the window's edge asked for
      // every token its input left of the window, with no room for
      // tokenization differences, so the provider could refuse it.
      // A nested child routed to the intermediate run instead of the root.
      // Its summary also dropped the key and rewrote the cached prefix.
      it.effect('a child keeps its prefix and summary budget', () =>
        Effect.gen(function* () {
          const session = yield* quietSession();
          const rootId = yield* publishTestRunStart(session);
          const parentId = yield* publishTestRunStart(
            session,
            generateRunId(),
            {
              parent: rootId,
            },
          );
          const runId = yield* publishTestRunStart(session, generateRunId(), {
            parent: parentId,
          });
          // The compaction's debug entry goes to the process log.
          const log = yield* captureLogEntries;
          const requests: TurnRequest[] = [];
          const scripted = scriptedModel([
            ...Array.from({ length: 8 }, (_, i) =>
              toolCallTurn([{ id: `call-${i + 1}`, name: 'probe' }]),
            ),
            textTurn('Summary.'),
            textTurn('Done.'),
          ]).model;
          const model: typeof scripted = {
            ...scripted,
            prepareTurn: (request) => {
              requests.push(request);
              return scripted.prepareTurn(request);
            },
          };
          yield* Effect.flatMap(openToolUse(), runToolUse).pipe(
            Effect.provide(
              toolUseLoopLayer({
                stopAfterCycle: true,
                runId,
                parentId,
                session,
                model,
                // A model whose whole output does not fit beside the
                // threshold's input.
                bound: {
                  config: buildTestModelConfig({ maxOutputTokens: 64_000 }),
                },
                tools: {
                  probe: {
                    definition: { name: 'probe', description: '' },
                    call: () =>
                      Effect.succeed({
                        status: 'executed' as const,
                        output: 'x'.repeat(80_000),
                      }),
                  },
                },
              }),
            ),
          );
          const compacting = log
            .at('DEBUG')
            .flatMap((entry) =>
              entry.message.startsWith('Compacting conversation (')
                ? [entry.annotations.data]
                : [],
            )
            .map((data) =>
              Schema.decodeUnknownSync(
                Schema.fromJsonString(
                  Schema.Struct({
                    inputTokens: Schema.Finite,
                    contextWindow: Schema.Finite,
                  }),
                ),
              )(data),
            );
          expect(compacting).toMatchObject([{ contextWindow: 200_000 }]);
          const [compacted] = compacting;
          assert(compacted !== undefined);
          const { inputTokens } = compacted;
          const previous = requests.at(-3);
          const summary = requests.at(-2);
          assert(previous && summary);
          expect(previous.cacheKey).toBe(rootId);
          expect(summary.cacheKey).toBe(rootId);
          expect(summary.continuation).toBeUndefined();
          expect(summary.system).toBe(previous.system);
          expect(summary.tools).toEqual(previous.tools);
          // The first six exchanges precede the two left in the tail.
          expect(summary.messages.slice(0, 13)).toEqual(
            previous.messages.slice(0, 13),
          );
          const limit = summary.maxOutputTokens;
          assert(limit != null);
          expect(limit + inputTokens).toBeLessThan(200_000);
        }),
      );

      // Failure modes of an agent's own context edit (`context` replace):
      // a range reaching into the response that asked for it; a range that
      // leaves a tool result without its call; two ranges of one response,
      // which must both apply, highest first, each against the view the
      // response was sent with; and an overlapping one, refused. A refused
      // range changes nothing and says why.
      it.effect('applies the replacements a response asked for', () =>
        Effect.gen(function* () {
          const session = yield* quietSession();
          const runId = yield* startedRun(session);
          const probe = {
            definition: { name: 'probe', description: '' },
            call: () =>
              Effect.succeed({ status: 'executed' as const, output: 'done' }),
          };
          const replace = (id: string, from: number, to: number) => ({
            id,
            name: 'context',
            input: { action: 'replace', from, to, with: `note ${id}` },
          });
          const { result, state } = yield* runScript({
            runId,
            session,
            tools: { probe, context: ContextTool },
            script: [
              toolCallTurn([{ id: 'call-1', name: 'probe' }]),
              toolCallTurn([{ id: 'call-2', name: 'probe' }]),
              // The view: [0] the task, [1] call-1, [2] its result, [3]
              // call-2, [4] its result; this response is message 5.
              toolCallTurn([
                replace('a', 3, 5),
                replace('orphan', 1, 2),
                replace('into', 1, 6),
                replace('overlap', 4, 5),
                replace('b', 1, 3),
              ]),
              textTurn('Done.'),
            ],
          });
          expect(result.outcome).toBe(RUN_OUTCOME.COMPLETED);
          const edits = yield* Context.get(session, SessionLog).rows(runId, [
            'context.edit',
          ]);
          expect(edits).toMatchObject([
            { payload: { cause: 'edit', range: { from: 3, to: 5 } } },
            { payload: { cause: 'edit', range: { from: 1, to: 3 } } },
          ]);
          assert(state !== null);
          expect(state.contextEdits).toEqual([]);
          const texts = state.messages.map((message) =>
            message.role === 'user'
              ? message.content.flatMap((part) =>
                  part.kind === 'text' ? [part.text] : [],
                )
              : message.role === 'tool'
                ? message.results.map(
                    ({ status, content }) =>
                      `${status}: ${content.flatMap((part) => (part.kind === 'text' ? [part.text] : [])).join('')}`,
                  )
                : [message.role],
          );
          expect(texts).toEqual([
            ['Do the thing.'],
            ['[Context you replaced]\n\nnote b'],
            ['[Context you replaced]\n\nnote a'],
            ['assistant'],
            [
              expect.stringMatching(
                /^success: Messages \[3, 5\) will be replaced/,
              ),
              expect.stringMatching(
                /^error: .*separate a tool call from its result/,
              ),
              expect.stringMatching(
                /^error: .*message 5 is the response that made this call/,
              ),
              expect.stringMatching(
                /^error: .*already asked to replace \[3, 5\)/,
              ),
              expect.stringMatching(
                /^success: Messages \[1, 3\) will be replaced/,
              ),
            ],
            ['assistant'],
          ]);
        }),
      );

      // Failure mode: a turn the model's output limit ended early was
      // shown as a complete answer, and nothing shown said so.
      it.effect('names the limit that ended an answer early', () =>
        Effect.gen(function* () {
          const session = yield* quietSession();
          const runId = yield* startedRun(session);
          const { result } = yield* runScript({
            runId,
            session,
            tools: {},
            script: [textTurn('The proof begins with the', 'length')],
          });
          expect(result.outcome).toBe(RUN_OUTCOME.COMPLETED);
          const shown = (yield* Context.get(session, SessionLog).display(
            runId,
          )).filter((row) => row.type === 'response');
          expect(shown).toMatchObject([
            { text: 'The proof begins with the', cut: 'length' },
          ]);
        }),
      );

      // Failure mode: a response's committed text opened rows beside the
      // ones its streams wrote live, so the transcript showed the turn's
      // thinking and answer twice until it was read again.
      it.effect('fills the rows its streams wrote with its response', () =>
        Effect.gen(function* () {
          const session = yield* quietSession();
          const runId = yield* startedRun(session);
          const log = Context.get(session, SessionLog);
          const { reader: view } = Context.get(session, SessionViewAccess);
          yield* view.subscribe([runId]);
          const answer = textTurn('The answer.');
          const { model } = scriptedModel([
            {
              ...answer,
              content: [
                {
                  kind: 'reasoning',
                  summary: [{ kind: 'text', text: 'Weighing it.' }],
                  evidence: null,
                },
                ...answer.content,
              ],
            },
          ]);
          const texts = (rows: readonly TranscriptRow[] = []) =>
            rows.flatMap((row) =>
              row.kind === 'thinking' || row.kind === 'assistant'
                ? [{ id: row.id, text: row.text.full, open: row.streaming }]
                : [],
            );
          // The response commits once the view shows both streams.
          const streaming = view.changes.pipe(
            Stream.takeUntil(
              (current) =>
                texts(transcriptOf(current, runId)?.rows).filter(
                  ({ open }) => open,
                ).length === 2,
            ),
            Stream.drain,
          );
          yield* Effect.flatMap(openToolUse(), runToolUse).pipe(
            Effect.provide(
              toolUseLoopLayer({
                stopAfterCycle: true,
                runId,
                session,
                tools: {},
                logger: new TraceEmitter((event) => log.publish(runId, event)),
                model: {
                  ...model,
                  streamTurn: (turn) =>
                    Stream.make(
                      { kind: 'delta', part: 'reasoning', text: 'Weighing' },
                      { kind: 'delta', part: 'text', text: 'The ans' },
                    ).pipe(
                      Stream.concat(streaming),
                      Stream.concat(model.streamTurn(turn)),
                    ),
                },
              }),
            ),
          );
          yield* log.drained;
          const live = texts(transcriptOf(view.current(), runId)?.rows);
          expect(live).toMatchObject([
            { text: 'Weighing it.', open: false },
            { text: 'The answer.', open: false },
          ]);
          const cold = yield* view.read([runId]);
          expect(texts(transcriptOf(cold, runId)?.rows)).toStrictEqual(live);
        }),
      );
    });
  },
);
