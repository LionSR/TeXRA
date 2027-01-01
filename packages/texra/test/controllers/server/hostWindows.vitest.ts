// Failure mode: cancelling a host call as the window receives it leaves the
// call open on either side, so the window's work runs on for nobody or the
// next call through the attachment waits behind a dead one.
//
// Failure mode: the client that controlled a Bot chat leaves while its run
// goes on, and the window of the client that stays is refused every request
// though nobody else controls the chat.

// Third-party imports
import { it, layer } from '@effect/vitest';
import {
  Cause,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  PubSub,
  Queue,
  Scheduler,
  Stream,
} from 'effect';
import { assert, expect } from 'vitest';

// Local imports
import type { Session } from '@texra-ai/worldline';
import {
  HostWindows,
  makeWindowTable,
} from '@texra/controllers/server/hostWindows';
import { makeConversationControl } from '@texra/controllers/server/service';
import { createFakeWorkspaceRoots } from '@test/support/FakePlatform';
import { startedRun } from '@test/support/scriptedRunLayers';
import { holdTestRun } from '@test/support/sessionTestUtils';
import {
  SessionGraph,
  sessionHandleOf,
  TestSession,
} from '@test/support/testKernel';

it.effect(
  'a cancelled call ends at the window and frees the attachment',
  () => {
    const table = makeWindowTable();
    // This host-call boundary needs only the session's identity and attachment;
    // no run or database is opened by the synthetic session.
    const unused = (): never => {
      throw new Error('This host-call fixture does not support session data.');
    };
    const session: Session = {
      roots: createFakeWorkspaceRoots({
        storagePath: '/host-call-test',
        workspaceRoot: '/host-call-project',
      }),
      get view() {
        return unused();
      },
      get records() {
        return unused();
      },
      get listRuns() {
        return unused();
      },
      deleteRuns: unused,
      readMedia: unused,
      start: unused,
      resume: unused,
      request: unused,
      attach: () => Effect.void,
    };
    return Effect.gen(function* () {
      const hosts = Context.get(
        yield* Layer.build(HostWindows.layer(table)),
        HostWindows,
      );
      // Vary the preceding work so normal scheduler yields can land between
      // the call's send, the window's receipt and the interruption.
      for (let padding = 0; padding < 32; padding++) {
        yield* Effect.scoped(
          Effect.gen(function* () {
            const received = yield* Deferred.make<void>();
            const ended = yield* Deferred.make<'interrupted' | 'answered'>();
            let calls = 0;
            yield* hosts.attachLocal(session, {
              readDiagnostics: () => {
                calls += 1;
                // The first call waits for its cancellation; a later one
                // answers at once.
                if (calls > 1) return Effect.succeed('No issues');
                return Deferred.succeed(received, undefined).pipe(
                  Effect.andThen(Effect.never),
                  Effect.onInterrupt(() =>
                    Deferred.succeed(ended, 'interrupted'),
                  ),
                );
              },
            });
            const read = table.editors.at(
              session.roots.storage,
            ).readDiagnostics;
            assert(read !== undefined);
            const request = {
              path: '/host-call-project/test.tex',
              command: 'count',
            } as const;
            const requester = yield* Effect.forkScoped(
              Effect.gen(function* () {
                for (let index = 0; index < padding; index++)
                  yield* Effect.sync(() => {});
                return yield* read(request);
              }).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 32)),
            );
            yield* Deferred.await(received);
            yield* Fiber.interrupt(requester);
            const interrupted = yield* Fiber.await(requester);
            assert(Exit.isFailure(interrupted));
            expect(Cause.hasInterruptsOnly(interrupted.cause)).toBe(true);
            expect(yield* Deferred.await(ended)).toBe('interrupted');
            expect(yield* read(request)).toBe('No issues');
          }),
        );
      }
    });
  },
);

layer(SessionGraph.hosted, { excludeTestServices: true })(
  'a Bot chat whose client left',
  (it) => {
    it.effect(
      'asks the window that stays, until another client claims it',
      () =>
        Effect.gen(function* () {
          const session = yield* TestSession.open();
          const handle = yield* sessionHandleOf(session);
          const runId = yield* startedRun(handle);
          yield* holdTestRun(handle, runId);
          const departures = yield* PubSub.unbounded<number>();
          const control = yield* makeConversationControl(session, {
            connected: Effect.succeed(new Set([1, 2, 3])),
            departures,
          });
          const table = makeWindowTable();
          const hosts = Context.get(
            yield* Layer.build(HostWindows.layer(table)),
            HostWindows,
          );
          const frames = yield* Queue.unbounded<string>();
          yield* hosts
            .attach(session, ['coordinate'], (id) =>
              control.controlledElsewhere(2, id),
            )
            .pipe(
              Stream.runForEach(({ kind }) => Queue.offer(frames, kind)),
              Effect.forkScoped,
            );
          expect(yield* Queue.take(frames)).toBe('attached');
          const { coordinate } = table.editors.at(session.roots.storage);
          assert(coordinate !== undefined);
          const ask = coordinate({
            runId,
            input: { tool: 'projects', request: { action: 'list' } },
          });

          yield* control.taken(1, runId);
          expect((yield* Effect.flip(ask)).message).toContain('controls');
          const released = yield* control.changes.pipe(
            Stream.filter(() => !control.controlledElsewhere(2, runId)),
            Stream.runHead,
            Effect.forkScoped({ startImmediately: true }),
          );
          yield* PubSub.publish(departures, 1);
          yield* Fiber.join(released);
          const answer = yield* Effect.forkScoped(Effect.exit(ask));
          // Raced so a refusal fails the test rather than leaving it waiting.
          expect(
            yield* Effect.race(
              Queue.take(frames),
              Effect.as(Fiber.join(answer), 'refused'),
            ),
          ).toBe('call');

          yield* control.taken(3, runId);
          expect((yield* Effect.flip(ask)).message).toContain('controls');
        }),
    );
  },
);
