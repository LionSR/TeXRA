import { rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

// Third-party imports
import { layer } from '@effect/vitest';
import { Effect, Fiber, Layer, Schedule, Stream, Context } from 'effect';
import { TestClock } from 'effect/testing';
import { describe, expect } from 'vitest';

// Local imports
import {
  ModelError,
  type TurnProtocolSchema,
  type TurnResult,
} from '@texra-ai/llm';
import { generateRunId } from '@texra-ai/worldline/schemas';
import { appendRow, positionRow } from '@agent/runtime/loop/rows';
import { openToolUse, runToolUse } from '@agent/runtime/loop/runLoop';
import { ModelAccess } from '@agent/runtime/modelAccess/ModelAccess';
import { attachedMedia, storedMediaParts } from '@agent/runtime/run/mediaInput';
import { RouteUnavailable } from '@common/errors/agentErrors';
import { Inbox } from '@agent/followUp/Inbox';
import { SessionRoots } from '@platform/workspaceRoots';
import {
  RunHistory,
  SessionLog,
  SessionViewAccess,
} from '@shared/session/runHistory';
import { type RunState } from '@shared/session/runState';
import { runViewOf } from '@shared/session/sessionView';
import {
  MODEL_RETRY_AT_RESET_SETTING,
  SUGGEST_FOLLOW_UPS_SETTING,
} from '@shared/state/stateSettings';
import {
  scriptedModel,
  startedRun,
  textTurn,
  toolUseLoopLayer,
  type ScriptedModel,
  type ScriptedRunInit,
  type ScriptedAttempt,
} from '@test/support/scriptedRunLayers';
import { nodeSpawnerLayer } from '@test/support/childProcessTestLayer';
import { nodePlatformLayer } from '@test/support/fsTestUtils';
import { holdTestRun, publishTestRows } from '@test/support/sessionTestUtils';
import {
  isolatedTestSession,
  sessionHandleOf,
  SessionGraph,
  TestSession,
} from '@test/support/testKernel';

// ---------------------------------------------------------------------------
// The loop harness: the run's own services over a real session run history and the
// session's real follow-up queue, with a scripted `Model` under the production
// invoker. The wait, the drain and the consumption are the production ones, so
// what a parked run does with input is exercised end to end.
// ---------------------------------------------------------------------------

interface LoopInit extends Omit<ScriptedRunInit, 'model'> {
  readonly script: readonly ScriptedAttempt[];
}

function loopProgram(init: LoopInit, model: ScriptedModel['model']) {
  return Effect.flatMap(openToolUse(), runToolUse).pipe(
    Effect.provide(toolUseLoopLayer({ ...init, model })),
  );
}

/**
 * Start a run that parks, for scenarios that drive it while it waits.
 * `park(n)` waits for the run's `n`-th committed `waiting` position from the
 * loop's start: the turn boundary, or a restored park with nothing queued.
 * Input a scenario enqueues after it lands on the queue or on a waiting
 * consumer; the wait takes what is queued first, so both orders deliver the
 * same batch.
 */
const forkLoop = Effect.fn('test.forkLoop')(function* (init: LoopInit) {
  const scripted = scriptedModel(init.script);
  const { reader } = Context.get(init.session, SessionViewAccess);
  const from = reader.head();
  const fiber = yield* Effect.forkChild(loopProgram(init, scripted.model));
  const run = init.runId;
  const park = (n: number) =>
    reader.eventBatches(from).pipe(
      Stream.map((batch) => batch.rows),
      Stream.flattenIterable,
      Stream.filter(
        (row) =>
          row.aggregateId === run &&
          row.type === 'run.position' &&
          row.payload.at === 'waiting',
      ),
      Stream.take(n + 1),
      Stream.runDrain,
    );
  return { fiber, ...scripted, park };
});

/** A 1x1 PNG. */
const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const quietSession = () => isolatedTestSession({ emit: () => {} });

/** {@link textTurn} on a provider that read its prompt from the cache. */
const cachedTurn = (text: string): TurnResult => ({
  ...textTurn(text),
  usage: {
    inputTokens: 50_000,
    outputTokens: 20,
    totalTokens: 50_020,
    cachedInputTokens: 49_900,
    cacheWriteTokens: null,
    reasoningTokens: null,
    toolUsePromptTokens: null,
  },
});

/** Read again until `done`. */
const until = <A>(read: Effect.Effect<A>, done: (value: A) => boolean) =>
  Effect.repeat(read, { schedule: Schedule.spaced('5 millis'), until: done });

/** The plain text of every user message the run recorded. */
function userTexts(state: RunState | null): string[] {
  return (state?.messages ?? []).flatMap((message) =>
    message.role === 'user'
      ? message.content.flatMap((part) =>
          part.kind === 'text' ? [part.text] : [],
        )
      : [],
  );
}

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'a run waiting for input',
  (it) => {
    describe('a parked child run', () => {
      it.effect(
        'delivers a follow-up its rows still queue exactly once, with the message it becomes (C3)',
        () =>
          Effect.gen(function* () {
            const session = yield* quietSession();
            const parentId = generateRunId();
            const runId = yield* startedRun(session, parentId);
            const asked = 'state where finiteness is used';

            const first = yield* forkLoop({
              runId,
              session,
              parentId,
              script: [textTurn('first cycle')],
            });
            yield* first.park(0);
            yield* Fiber.interrupt(first.fiber);
            // A crash between admission and the consuming batch leaves the row
            // and nothing else: no process holds the follow-up in memory.
            const queued = {
              type: 'followup.queued' as const,
              aggregateId: runId,
              followUpId: 'follow-up-1',
              content: { text: asked, from: { kind: 'user' as const } },
            };
            yield* publishTestRows(session, [queued]);

            const resumed = yield* forkLoop({
              runId,
              session,
              parentId,
              resume: true,
              script: [textTurn('second cycle'), textTurn('never reached')],
            });
            yield* resumed.park(0);
            const resumedState = yield* Context.get(session, RunHistory).load(
              runId,
            );
            expect(userTexts(resumedState)).toContain(asked);
            expect(
              (yield* Context.get(session, SessionLog).inbox(runId)).followUps,
            ).toEqual([]);
            yield* Fiber.interrupt(resumed.fiber);

            // A producer that replays the delivery after a restart writes the
            // same id again; it names a follow-up already consumed.
            yield* publishTestRows(session, [queued]);
            const again = yield* forkLoop({
              runId,
              session,
              parentId,
              resume: true,
              script: [textTurn('never reached')],
            });
            yield* again.park(0);
            expect(again.attempts()).toBe(0);
            expect(
              userTexts(
                yield* Context.get(session, RunHistory).load(runId),
              ).filter((text) => text === asked),
            ).toEqual([asked]);
            yield* Fiber.interrupt(again.fiber);
          }),
      );

      it.effect(
        'a one-shot child resumed for a queued message runs its turn, then ends',
        () =>
          Effect.gen(function* () {
            const session = yield* quietSession();
            const parentId = generateRunId();
            const runId = yield* startedRun(session, parentId);
            const first = yield* forkLoop({
              runId,
              session,
              parentId,
              stopAfterCycle: true,
              script: [textTurn('first cycle')],
            });
            expect((yield* Fiber.join(first.fiber)).outcome).toBe('completed');

            // Its parent's message, queued once the child ended: the resume
            // that delivers it runs the turn it asks for, not the end alone.
            const asked = 'now check the boundary case';
            yield* publishTestRows(session, [
              {
                type: 'followup.queued' as const,
                aggregateId: runId,
                followUpId: 'follow-up-2',
                content: {
                  text: asked,
                  from: { kind: 'run' as const, runId: parentId },
                },
              },
            ]);

            const resumed = yield* forkLoop({
              runId,
              session,
              parentId,
              stopAfterCycle: true,
              resume: true,
              script: [textTurn('second cycle')],
            });
            expect((yield* Fiber.join(resumed.fiber)).outcome).toBe(
              'completed',
            );
            expect(resumed.attempts()).toBe(1);
            expect(
              userTexts(yield* Context.get(session, RunHistory).load(runId)),
            ).toContain(asked);
          }),
      );
    });

    describe('a parked root run', () => {
      it.effect(
        'answers a follow-up consumed just before the loop exited',
        () =>
          Effect.gen(function* () {
            const session = yield* quietSession();
            const runId = yield* startedRun(session);
            const first = yield* forkLoop({
              runId,
              session,
              script: [textTurn('first')],
            });
            yield* first.park(0);
            yield* Fiber.interrupt(first.fiber);

            // The rows `FollowUps.consume` commits, and then nothing: the
            // process ended before the turn that answers them began.
            const parked = yield* Context.get(session, RunHistory)
              .load(runId)
              .pipe(Effect.orDie);
            if (parked === null) throw new Error('The run has no run history.');
            const cell = yield* Context.get(session, RunHistory).open(runId);
            yield* cell.append([
              appendRow(runId, [
                {
                  role: 'user',
                  content: [{ kind: 'text', text: 'answer me' }],
                },
              ]),
              positionRow(runId, parked, 'turn.ready'),
            ]);

            const resumed = yield* forkLoop({
              runId,
              session,
              resume: true,
              script: [textTurn('answered')],
            });
            yield* resumed.park(0);
            yield* Fiber.interrupt(resumed.fiber);

            expect(resumed.attempts()).toBe(1);
          }),
      );

      it.effect(
        "is told that a worker's turn failed, not given its earlier reply",
        () =>
          Effect.gen(function* () {
            const session = yield* TestSession.open();
            const handle = yield* sessionHandleOf(session);
            const runId = yield* startedRun(handle);
            yield* holdTestRun(handle, runId);
            const { reader } = Context.get(handle, SessionViewAccess);
            const { historyId } = reader;
            const run = runViewOf(session.view.current().listing, runId);
            yield* session.request({
              kind: 'followUp.report',
              runId,
              target: {
                historyId,
                createdAt: run?.createdAt ?? 0,
              },
              sender: {
                workspace: '/paper',
                historyId,
                createdAt: 1,
                runId: generateRunId(),
                label: 'Agent',
                activation: 1,
                turn: 2,
                standing: {
                  kind: 'waiting',
                  held: true,
                  failed: {
                    failure: {
                      source: 'model',
                      kind: 'provider-rejection',
                      message: 'No credit left',
                    },
                  },
                },
              },
              output: { response: 'No credit left', files: [] },
            });
            const { followUps } = yield* Context.get(handle, SessionLog).inbox(
              runId,
            );
            expect(followUps).toMatchObject([
              { content: { delivery: { message: 'No credit left' } } },
            ]);
          }),
      );

      it.effect('goes on under its model when a switch cannot bind', () =>
        Effect.gen(function* () {
          const session = yield* quietSession();
          const runId = yield* startedRun(session);
          const { model } = scriptedModel([textTurn('still here')]);
          const { outcome } = yield* Effect.gen(function* () {
            const opened = yield* openToolUse();
            yield* opened.followUps.controls.switchModel('other-model');
            return yield* runToolUse(opened);
          }).pipe(
            Effect.provideService(ModelAccess, {
              bind: () =>
                Effect.fail(
                  new RouteUnavailable({ message: 'No API key is set.' }),
                ),
              planResetAt: () => Effect.undefined,
            }),
            Effect.provide(
              toolUseLoopLayer({ runId, session, model, stopAfterCycle: true }),
            ),
          );
          expect(outcome).toBe('completed');
        }),
      );

      it.effect(
        'suggests what to send next on the turn’s own prefix, and drops an unfinished request for input',
        () =>
          Effect.gen(function* () {
            const session = yield* quietSession();
            const { config } = Context.get(session, SessionRoots);
            yield* Effect.acquireRelease(
              config.update(SUGGEST_FOLLOW_UPS_SETTING.key, true, 'global'),
              () =>
                Effect.orDie(
                  config.update(
                    SUGGEST_FOLLOW_UPS_SETTING.key,
                    undefined,
                    'global',
                  ),
                ),
            );
            const runId = yield* startedRun(session);
            const run = yield* forkLoop({
              runId,
              session,
              script: [
                cachedTurn('Shall I check the appendix too?'),
                cachedTurn('1. Yes, check the appendix\n- "No, stop here"\n'),
                cachedTurn('the job finished'),
                cachedTurn('checked'),
                'hang',
                cachedTurn('done'),
              ],
            });
            const { reader } = Context.get(session, SessionViewAccess);
            const suggested = Effect.map(
              reader.read([]),
              (view) => runViewOf(view.listing, runId)?.suggestedFollowUps,
            );
            const send = (text: string) =>
              Context.get(session, Inbox)
                .submit(runId, { text, from: { kind: 'user' } })
                .pipe(Effect.provide(session));

            expect(
              yield* until(suggested, (messages) => messages?.length !== 0),
            ).toEqual(['Yes, check the appendix', 'No, stop here']);
            const [turn, aside] = run.requests;
            // What the provider caches of the turn's request is a prefix of
            // this one, under the same tools and controls.
            expect(aside).toMatchObject({
              system: turn?.system,
              tools: turn?.tools,
              controls: turn?.controls,
            });
            expect(aside?.messages.slice(0, turn?.messages.length)).toEqual(
              turn?.messages,
            );

            yield* holdTestRun(session, runId);
            // A turn no person started asks for no suggestions, or a task
            // that wakes itself would pay for them unattended.
            yield* Context.get(session, Inbox)
              .submit(runId, {
                text: 'look at the job',
                from: { kind: 'self', due: 0 },
              })
              .pipe(Effect.provide(session));
            yield* until(Effect.sync(run.attempts), (n) => n === 3);
            yield* run.park(1);
            yield* send('Yes, check the appendix');
            // The next turn's own request never answers; input ends it.
            yield* until(Effect.sync(run.attempts), (n) => n === 5);
            expect(yield* suggested).toEqual([]);
            yield* send('and stop');
            yield* until(Effect.sync(run.attempts), (n) => n >= 6);
            yield* Fiber.interrupt(run.fiber);

            const state = yield* Context.get(session, RunHistory).load(runId);
            expect(userTexts(state).slice(-2)).toEqual([
              'Yes, check the appendix',
              'and stop',
            ]);
          }),
      );
    });

    // What can go wrong with a turn that sends itself again: too early, lost
    // to a restart, or billed to an account the person did not choose.
    describe('a turn whose plan ran out', () => {
      const PLAN = 'glm-coding-plan-subscription';
      const onPlan = {
        billing: PLAN,
        route: {
          kind: 'api-key',
          endpoint: 'https://api.z.ai',
          provider: 'glm',
          plan: PLAN,
        },
        account: 'one',
      } as const;
      const HOUR = 3_600_000;
      const limitReached = new ModelError({
        kind: 'provider-rejection',
        message: 'Usage limit reached',
        status: 429,
        retryable: false,
        quota: { plan: PLAN, resetAt: HOUR },
      });

      it.effect.each([
        { name: 'on the same plan', bound: onPlan, sent: 1 },
        { name: 'never on an API key', bound: {}, sent: 0 },
        {
          name: 'never on another account of the plan',
          bound: { ...onPlan, account: 'two' },
          sent: 0,
        },
        {
          name: 'never once the setting is turned off',
          bound: onPlan,
          turnedOff: true,
          sent: 0,
        },
      ])(
        'is sent again after the reset, across a restart, $name',
        ({ bound, turnedOff, sent }) =>
          Effect.gen(function* () {
            const session = yield* quietSession();
            const runId = yield* startedRun(session);
            const history = Context.get(session, RunHistory);
            const first = yield* forkLoop({
              runId,
              session,
              bound: onPlan,
              script: [limitReached],
            });
            yield* first.park(0);
            yield* Fiber.interrupt(first.fiber);
            const asked = userTexts(yield* history.load(runId));

            const resumed = yield* forkLoop({
              runId,
              session,
              resume: true,
              bound,
              script: [textTurn('went on')],
            });
            yield* resumed.park(0);
            if (turnedOff) {
              const { config } = Context.get(session, SessionRoots);
              const { key } = MODEL_RETRY_AT_RESET_SETTING;
              yield* Effect.acquireRelease(
                config.update(key, false, 'global'),
                () => Effect.orDie(config.update(key, undefined, 'global')),
              );
            }
            yield* TestClock.adjust(HOUR);
            expect(resumed.attempts()).toBe(0);
            yield* TestClock.adjust('1 minute');
            // The turn sent, or the wait written again without its time.
            if (sent > 0 || turnedOff) yield* resumed.park(1);
            expect(resumed.attempts()).toBe(sent);
            const state = yield* history.load(runId);
            expect(state?.failed?.resendAt).toBeUndefined();
            expect(userTexts(state)).toEqual(asked);
            yield* Fiber.interrupt(resumed.fiber);
          }).pipe(Effect.provide(TestClock.layer())),
      );
    });

    describe('a follow-up with media', () => {
      // #13874: a pasted file swept from storage after its send still reaches
      // the model, which reads it from the store by address.
      it.effect('reaches the model from the store once its file is gone', () =>
        Effect.gen(function* () {
          const session = yield* quietSession();
          const runId = yield* startedRun(session);
          yield* Context.get(session, SessionLog).drained;
          const file = path.join(os.tmpdir(), `texra-${generateRunId()}.png`);
          writeFileSync(file, Buffer.from(PIXEL, 'base64'));
          const attached = yield* attachedMedia(
            [{ path: file, reference: '[Image #2]' }],
            Context.get(session, SessionRoots),
          ).pipe(
            Effect.provide(Layer.merge(nodePlatformLayer, nodeSpawnerLayer)),
          );
          rmSync(file);
          expect(attached?.media[0]?.reference).toBe('[Image #2]');
          const inbox = Context.get(session, Inbox);
          yield* holdTestRun(session, runId);
          yield* inbox
            .submit(runId, {
              text: 'see the pixel [Image #2]',
              from: { kind: 'user' },
              attached,
            })
            .pipe(Effect.provide(session));
          yield* inbox
            .submit(
              runId,
              { text: 'after the answer', from: { kind: 'user' } },
              { holdUntil: 'turn' },
            )
            .pipe(Effect.provide(session));

          const run = yield* forkLoop({
            runId,
            session,
            bound: { supportsVision: true },
            script: [textTurn('seen'), textTurn('done')],
          });
          yield* run.park(1);
          yield* Fiber.interrupt(run.fiber);
          const state = yield* Context.get(session, RunHistory)
            .load(runId)
            .pipe(Effect.orDie);

          const digest = attached?.media[0]?.digest ?? '';
          // Both messages were ready before the first request. Only the
          // one explicitly held for the next turn waits for an answer.
          expect(
            state?.messages.filter((m) => m.role !== 'system').slice(-4),
          ).toMatchObject([
            {
              role: 'user',
              content: [
                { kind: 'text', text: 'see the pixel [Image #2]' },
                { kind: 'image', mimeType: 'image/png', digest },
              ],
            },
            { role: 'assistant' },
            {
              role: 'user',
              content: [{ kind: 'text', text: 'after the answer' }],
            },
            { role: 'assistant' },
          ]);
          expect(
            (yield* Context.get(session, SessionLog).blobs([digest]))(digest),
          ).toBe(PIXEL);
        }),
      );

      // A BMP was sent to every protocol as an image part, and Responses
      // and Anthropic failed the turn for it.
      it.effect('is an image part only where the protocol takes its type', () =>
        Effect.gen(function* () {
          const sentTo = (protocol: typeof TurnProtocolSchema.Type) =>
            storedMediaParts(
              { name: 'pixel.bmp', mimeType: 'image/bmp', digest: 'digest' },
              '',
              {
                config: {
                  capabilities: {
                    supportsVision: true,
                    supportsNativePdf: true,
                    supportsNativeAudio: true,
                  },
                },
                origin: { protocol },
              },
            );
          expect(yield* sentTo('openai-responses')).toHaveProperty('notSent');
          expect(yield* sentTo('anthropic-messages')).toHaveProperty('notSent');
          expect(yield* sentTo('google-interactions')).toEqual({
            parts: [{ kind: 'image', mimeType: 'image/bmp', digest: 'digest' }],
            kind: 'image',
          });
        }),
      );

      // Raw L16 audio was sent to Google and Opus to Responses, and each
      // codec failed the turn for it.
      it.effect('is an audio part only where the protocol takes its type', () =>
        Effect.gen(function* () {
          const sentTo = (
            protocol: typeof TurnProtocolSchema.Type,
            mimeType: string,
          ) =>
            storedMediaParts({ name: 'clip', mimeType, digest: 'digest' }, '', {
              config: {
                capabilities: {
                  supportsVision: true,
                  supportsNativePdf: true,
                  supportsNativeAudio: true,
                },
              },
              origin: { protocol },
            });
          expect(
            yield* sentTo('google-interactions', 'audio/l16'),
          ).toHaveProperty('notSent');
          expect(
            yield* sentTo('openai-responses', 'audio/opus'),
          ).toHaveProperty('notSent');
          expect(yield* sentTo('google-interactions', 'audio/opus')).toEqual({
            parts: [
              { kind: 'audio', mimeType: 'audio/opus', digest: 'digest' },
            ],
          });
        }),
      );
    });
  },
);
