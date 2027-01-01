// Failure mode: cancelling a host call as the window receives it leaves the
// call open on either side, so the window's work runs on for nobody or the
// next call through the attachment waits behind a dead one.
//
// Failure mode: the client that drove a Bot chat leaves while its run goes
// on, and the window of the client that stays is refused every request.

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
  Queue,
  Scheduler,
  Stream,
} from 'effect';
import { assert, expect } from 'vitest';

// Local imports
import type { Session } from '@texra-ai/worldline';
import { generateRunId } from '@texra-ai/worldline/schemas';
import {
  HostWindows,
  makeWindowTable,
} from '@texra/controllers/server/hostWindows';
import { createFakeWorkspaceRoots } from '@test/support/FakePlatform';
import { SessionGraph, TestSession } from '@test/support/testKernel';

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
      'asks the window that stays, until a client drives the chat',
      () =>
        Effect.gen(function* () {
          const session = yield* TestSession.open();
          const runId = generateRunId();
          const table = makeWindowTable();
          const hosts = Context.get(
            yield* Layer.build(HostWindows.layer(table)),
            HostWindows,
          );
          const asked = yield* Queue.unbounded<number>();
          /** Attach a window of `client`, and say when a call reaches it. */
          const open = Effect.fnUntraced(function* (client: number) {
            const attached = yield* Deferred.make<void>();
            yield* hosts.attach(session, ['coordinate'], client).pipe(
              Stream.runForEach(({ kind }) =>
                kind === 'attached'
                  ? Deferred.succeed(attached, undefined)
                  : Queue.offer(asked, client),
              ),
              Effect.forkScoped,
            );
            yield* Deferred.await(attached);
          });
          yield* open(2);
          const { coordinate } = table.editors.at(session.roots.storage);
          assert(coordinate !== undefined);
          const ask = coordinate({
            runId,
            input: { tool: 'projects', request: { action: 'list' } },
          });
          // Raced so a refusal fails the test rather than leaving it waiting.
          const reached = Effect.race(
            Queue.take(asked),
            Effect.as(Effect.exit(ask), 'refused'),
          );

          yield* hosts.drive(1, runId);
          expect(yield* reached).toBe(2);
          yield* hosts.drive(2, runId);
          yield* open(3);
          expect(yield* reached).toBe(2);
          yield* hosts.drive(3, runId);
          expect(yield* reached).toBe(3);
        }),
    );
  },
);
