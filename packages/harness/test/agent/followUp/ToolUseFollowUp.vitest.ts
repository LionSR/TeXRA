/**
 * A message's admission to a run, over a real session: its log, its run
 * registry and its inbox, with the store failed where a case needs a write
 * that does not land.
 */
import { layer } from '@effect/vitest';
import { Context, Effect, Exit, Fiber, Scheduler, Schema } from 'effect';
import { assert, expect } from 'vitest';

import {
  AgentConfigSchema,
  RunIdSchema,
  type RunId,
} from '@texra-ai/worldline/schemas';
import { Inbox } from '@agent/followUp/Inbox';
import { FollowUpReader, needsWake } from '@agent/followUp/FollowUpReader';
import { openToolUse } from '@agent/runtime/loop/runLoop';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { RunRegistry } from '@agent/runtime/runRegistry';
import { SessionLog, SessionViewAccess } from '@shared/session/runHistory';
import { seedRunRecord } from '@test/support/runRecordSeeds';
import {
  scriptedModel,
  startedRun,
  toolUseLoopLayer,
} from '@test/support/scriptedRunLayers';
import { runStart } from '@test/support/sessionRows';
import { holdTestRun, publishTestRows } from '@test/support/sessionTestUtils';
import {
  persistentTestSession,
  failNextAppend,
} from '@test/support/storeFaults';
import {
  FakeHost,
  isolatedTestSession,
  SessionGraph,
} from '@test/support/testKernel';

/** The text of every `followup.queued` row the run holds, in commit order. */
const queuedTexts = (session: Context.Context<SessionServices>, runId: RunId) =>
  Effect.gen(function* () {
    const log = Context.get(session, SessionLog);
    yield* log.drained;
    const rows = yield* log.display(runId);
    return rows.flatMap((row) =>
      row.type === 'followup.queued' && 'text' in row.content
        ? [row.content.text]
        : [],
    );
  });

/** What `input` takes now without blocking (nothing is consumed). */
const taken = (input: FollowUpReader) =>
  Effect.gen(function* () {
    const seen = yield* input.read;
    const batch = seen.pending ? yield* input.next(seen) : null;
    return batch?.kind !== 'followUps'
      ? []
      : batch.followUps.flatMap(({ content }) =>
          'text' in content ? [content.text] : [],
        );
  });

const chat = () =>
  Schema.decodeUnknownSync(AgentConfigSchema)({
    label: 'chat',
    model: 'test-model',
  });

const user = (text: string) => ({ text, from: { kind: 'user' as const } });

const childResult = (deliveryId: string) => ({
  text: 'child result',
  from: { kind: 'run' as const, runId: RunIdSchema.make('c41dc41dc41d') },
  deliveryId,
});

layer(SessionGraph.hosted, { excludeTestServices: true })('run input', (it) => {
  it.layer(FakeHost.layer({}), { buildPerTest: true })((it) => {
    it.effect(
      'orders concurrent submissions to an idle run, their fibers yielding every few steps',
      () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const runId = yield* startedRun(session);
          // A run with a configuration to continue under takes a message.
          yield* seedRunRecord(session, runId, chat());

          const fibers = [];
          for (const text of ['one', 'two', 'three']) {
            fibers.push(
              yield* Effect.forkChild(
                Context.get(session, Inbox)
                  .submit(runId, user(text))
                  .pipe(
                    Effect.provide(session),
                    Effect.provideService(Scheduler.MaxOpsBeforeYield, 3),
                  ),
              ),
            );
          }
          // Each send commits in call order, whatever the interleaving: the
          // run's send lane holds a later send until the earlier one's row.
          // The first send wakes the idle run; a later one may find it live.
          const statuses = [];
          for (const fiber of fibers)
            statuses.push((yield* Fiber.join(fiber)).status);
          expect(statuses[0]).toBe('queued');
          expect(statuses.every((status) => status !== 'failed')).toBe(true);
          expect(yield* queuedTexts(session, runId)).toEqual([
            'one',
            'two',
            'three',
          ]);
        }),
    );

    // A stored script may have queued input and even
    // claim it takes messages, though there is no turn to read one.
    it.effect(
      'the inbox cannot send to or wake a script for pending work',
      () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const runId = RunIdSchema.make('2f2d6d73f292');
          const inbox = Context.get(session, Inbox);
          yield* publishTestRows(session, [
            runStart(runId, {
              identity: { kind: 'script', title: 'once' },
              takesFollowUps: true,
            }),
            {
              type: 'followup.queued',
              aggregateId: runId,
              followUpId: 'old',
              content: user('pending'),
            },
          ]);
          expect(
            needsWake(yield* Context.get(session, SessionLog).inbox(runId), 0),
          ).toBe(false);
          expect(
            yield* inbox
              .submit(runId, childResult('result'))
              .pipe(Effect.provide(session)),
          ).toMatchObject({ status: 'failed' });
          expect(yield* queuedTexts(session, runId)).toEqual(['pending']);
        }),
    );

    it.effect(
      'a one-shot run takes no messages while the view is loading',
      () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const runId = RunIdSchema.make('2f2d6d73f290');
          yield* publishTestRows(session, [
            runStart(runId, { takesFollowUps: false }),
          ]);
          yield* holdTestRun(session, runId);
          // The sender can reach the stored run before its listing arrives.
          const loading = Context.add(session, SessionViewAccess, {
            ...Context.get(session, SessionViewAccess),
            run: () => undefined,
          });
          const result = yield* Context.get(session, Inbox)
            .submit(runId, user('one more'))
            .pipe(Effect.provide(loading));
          expect(result.status).toBe('failed');
          expect(yield* queuedTexts(session, runId)).toEqual([]);
        }),
    );

    it.effect(
      'limits concurrent sends to twenty pending wakes and accepts retries',
      () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const runId = yield* startedRun(session);
          yield* holdTestRun(session, runId);
          const inbox = Context.get(session, Inbox);
          const send = (id: string) =>
            inbox
              .submit(runId, {
                text: id,
                from: { kind: 'self', due: 2_000_000_000_000 },
                deliveryId: id,
              })
              .pipe(Effect.provide(session));
          for (let i = 0; i < 19; i++) yield* send(String(i));
          const results = yield* Effect.all([send('a'), send('b')], {
            concurrency: 'unbounded',
          });
          expect(results.map(({ status }) => status).toSorted()).toEqual([
            'failed',
            'sent',
          ]);
          expect((yield* send('0')).status).toBe('sent');
          expect(yield* queuedTexts(session, runId)).toHaveLength(20);
          yield* inbox.cancelWake(runId, '0');
          expect((yield* send('c')).status).toBe('sent');
        }),
    );

    // A person cancelled a note after the reader selected it with a
    // correction. The next request still included both.
    it.effect('delivers only the messages still pending at commit', () =>
      Effect.gen(function* () {
        const session = yield* isolatedTestSession();
        const runId = yield* startedRun(session);
        yield* holdTestRun(session, runId);
        yield* Effect.gen(function* () {
          const { cell, followUps } = yield* openToolUse();
          const inbox = yield* Inbox;
          yield* inbox.submit(runId, {
            text: 'reminder',
            from: { kind: 'self', due: 1 },
            deliveryId: 'reminder',
          });
          yield* inbox.submit(runId, user('correction'));
          const batch = (yield* followUps.reader.read).batch('turn');
          assert(batch && batch.followUps.length === 2);
          yield* inbox.cancelWake(runId, 'reminder');
          yield* inbox.submit(runId, user('later'));
          const state = yield* followUps.consume(cell, batch);
          expect(state.messages.at(-1)).toEqual({
            role: 'user',
            content: [{ kind: 'text', text: 'correction' }],
          });
          expect(yield* taken(followUps.reader)).toEqual(['later']);
        }).pipe(
          Effect.provide(
            toolUseLoopLayer({
              runId,
              session,
              model: scriptedModel([]).model,
            }),
          ),
        );
      }),
    );

    it.effect('admits a replayed child delivery at most once', () =>
      Effect.gen(function* () {
        const session = yield* isolatedTestSession();
        const runId = yield* startedRun(session);
        yield* holdTestRun(session, runId);
        const delivery = childResult('exec-1:turn:1:delivery');

        // A producer repeating the same logical result must not append
        // another parent message; the live generation reads the one row.
        for (let replay = 0; replay <= 100; replay++) {
          expect(
            yield* Context.get(session, Inbox)
              .submit(runId, delivery)
              .pipe(Effect.provide(session)),
          ).toEqual({ status: 'sent' });
        }
        expect(yield* queuedTexts(session, runId)).toEqual(['child result']);
      }),
    );

    it.effect(
      'rejects messages from other runs and late wake requests after Stop',
      () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const runId = yield* startedRun(session);
          yield* seedRunRecord(session, runId, chat());
          yield* Context.get(session, RunRegistry).stop(runId, 'user');
          const peer = {
            kind: 'run' as const,
            runId: RunIdSchema.make('c41dc41dc41d'),
          };

          const self = { kind: 'self' as const, due: 2_000_000_000_000 };
          for (const from of [peer, self]) {
            const result = yield* Context.get(session, Inbox)
              .submit(runId, { text: 'carry on', from })
              .pipe(Effect.provide(session));
            expect(result.status).toBe('failed');
          }
          expect(yield* queuedTexts(session, runId)).toEqual([]);
        }),
    );

    // A child's last activation has already ended. A second message during
    // its next opening must not undo the parent's Stop after the fiber exits.
    it.effect(
      'keeps a stopped child’s unread messages for the next user request',
      () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const parent = RunIdSchema.make('2f2d6d73f290');
          const id = yield* startedRun(session, parent);
          const runs = Context.get(session, RunRegistry);
          const inbox = Context.get(session, Inbox);
          yield* seedRunRecord(session, id, chat());
          yield* runs.stop(id, 'cap');
          const opening = yield* runs.register(id, Effect.never);
          for (const text of ['one', 'two'])
            yield* inbox.submit(id, user(text)).pipe(Effect.provide(session));
          yield* runs.stop(parent, 'user');
          expect((yield* Effect.flip(opening.answer))._tag).toBe('RunStopped');
          const log = Context.get(session, SessionLog);
          const stopped = yield* log.inbox(id);
          expect((yield* log.facts(id))?.stop?.reason).toBe('cap');
          expect(needsWake(stopped, 0)).toBe(false);
          yield* inbox
            .submit(id, user('continue'))
            .pipe(Effect.provide(session));
          expect(needsWake(yield* log.inbox(id), 0)).toBe(true);
          const reader = new FollowUpReader(id, log);
          expect(yield* taken(reader)).toEqual(['one', 'two', 'continue']);
        }),
    );

    it.effect(
      'delivers a successor reader every row still queued, in commit order',
      () =>
        Effect.gen(function* () {
          const session = yield* isolatedTestSession();
          const inbox = Context.get(session, Inbox);
          const id = yield* startedRun(session);
          const log = Context.get(session, SessionLog);
          yield* holdTestRun(session, id);
          for (const text of [
            'during the first generation',
            'between generations',
          ])
            yield* inbox.submit(id, user(text)).pipe(Effect.provide(session));
          expect(needsWake(yield* log.inbox(id), 0)).toBe(true);

          const input = new FollowUpReader(id, log);
          expect(yield* taken(input)).toEqual([
            'during the first generation',
            'between generations',
          ]);
        }),
    );

    // #9531: the second send of a delivery must not be told `duplicate`
    // for a first write that never landed.
    it.effect(
      'judges a concurrent duplicate against the first write, never before it settles',
      () =>
        Effect.gen(function* () {
          const { roots } = yield* FakeHost;
          const session = yield* persistentTestSession();
          const inbox = Context.get(session, Inbox);
          const id = yield* startedRun(session);
          yield* holdTestRun(session, id);
          yield* failNextAppend(roots.storage, 'followup.queued');
          const delivery = childResult('exec-2:turn:1:delivery');

          const submit = inbox
            .submit(id, delivery)
            .pipe(Effect.provide(session), Effect.exit);
          const [first, second] = yield* Effect.all([submit, submit], {
            concurrency: 'unbounded',
          });

          expect(Exit.isFailure(first)).toBe(true);
          expect(second).toEqual(Exit.succeed({ status: 'sent' }));
          expect(yield* queuedTexts(session, id)).toEqual(['child result']);
        }),
    );
  });
});
