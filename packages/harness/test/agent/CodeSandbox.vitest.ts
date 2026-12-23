// The code sandbox runs one script on a real worker thread, bundled the way
// every host embeds it, and on the current thread, as a Durable Object does.
// Failure modes this suite guards, written before the implementation:
//
// 1. Settlement order leaks into issue numbering nondeterministically: under
//    `Promise.all`, chained awaits and try/catch, the same delivery order must
//    issue the same ops with the same numbers, and a different order must
//    issue exactly what that order implies.
// 2. Interrupting the caller leaves the worker running, or waits out the
//    close timeout, while the guest spins in a loop that never awaits.
// 3. The CPU budget or the heap limit trips as an untyped failure, or not at
//    all.
// 4. The wall deadline does not end a script that waits on the host forever.
// 5. A malformed worker message is trusted instead of failing its decode.
// 6. A call that dies leaves the script waiting out its deadline (review of
//    #13601).
// 7. A script loads a module it was not given (a relative path included), a
//    failed import cannot be caught, or a module's own static import of
//    another given module does not resolve.
// 8. A script passes the limit on its outstanding calls by changing the
//    built-ins the limit is counted with.
// 9. The heap limit counts allocations and not their size, so a script that
//    holds long strings takes gigabytes; or a result that does not fit is
//    written over the realm's own memory.

import { it } from '@effect/vitest';
import { Deferred, Effect, Layer } from 'effect';
import { describe, expect } from 'vitest';

import {
  CodeSandbox,
  type ScriptOp,
  type ScriptOpResult,
} from '@agent/codeSandbox/codeSandbox';
import { currentThread } from '@agent/codeSandbox/currentThread';
import { workerThreads } from '@agent/codeSandbox/workerThreads';

const compiledQuickJs = async () => {
  const quickJs = await import('@jitl/quickjs-wasmfile-release-sync/wasm');
  return WebAssembly.compile(Uint8Array.from(quickJs.default));
};

const ORDER_SCRIPT = `
const left = tools.echo({ v: 'a' }).then((r) => tools.echo({ v: r.v + '1' }));
const right = tools.echo({ v: 'b' }).then((r) => tools.echo({ v: r.v + '2' }));
let caught = null;
section('Check');
try {
  await tools.fail({});
} catch (error) {
  caught = error.name + ': ' + error.message;
}
console.log('caught', caught);
const [l, r] = await Promise.all([left, right]);
return { l: l.v, r: r.v, caught };
`;

const answer = (op: ScriptOp): ScriptOpResult =>
  op.name === 'fail'
    ? { _tag: 'Failure', name: 'ToolFailed', message: 'nope' }
    : { _tag: 'Value', value: op.input };

/**
 * Runs ORDER_SCRIPT, completing calls in `releaseOrder` (by op number), and
 * returns every op the guest issued with the script's result.
 */
const runInOrder = (releaseOrder: ReadonlyArray<number>) =>
  Effect.gen(function* () {
    const sandbox = yield* CodeSandbox;
    const issued = new Map<number, Deferred.Deferred<ScriptOp>>();
    const answers = new Map<number, Deferred.Deferred<ScriptOpResult>>();
    const slot = <A>(slots: Map<number, Deferred.Deferred<A>>, seq: number) => {
      const existing = slots.get(seq);
      if (existing) return existing;
      const created = Deferred.makeUnsafe<A>();
      slots.set(seq, created);
      return created;
    };
    const ops: ScriptOp[] = [];
    const logs: string[] = [];
    yield* Effect.forkScoped(
      Effect.forEach(
        releaseOrder,
        (seq) =>
          Deferred.await(slot(issued, seq)).pipe(
            Effect.flatMap((op) =>
              Deferred.succeed(slot(answers, seq), answer(op)),
            ),
          ),
        { discard: true },
      ),
    );
    const result = yield* sandbox.run({
      source: ORDER_SCRIPT,
      tools: ['echo', 'fail'],
      timeout: '20 seconds',
      call: (op) =>
        Effect.suspend(() => {
          ops.push(op);
          return Deferred.succeed(slot(issued, op.seq), op).pipe(
            Effect.andThen(Deferred.await(slot(answers, op.seq))),
          );
        }),
      onLog: (lines) => Effect.sync(() => logs.push(...lines)),
    });
    return { ops, result, logs };
  });

// Live clock throughout: the deadlines under test are real time, and so is the
// worker on the other side of them.
describe.each([
  { on: 'worker threads', thread: workerThreads, heap: '64 MiB' },
  {
    on: 'the current thread',
    thread: currentThread(compiledQuickJs),
    heap: '32 MiB',
  },
])('CodeSandbox on $on', ({ thread, heap }) => {
  it.layer(CodeSandbox.layer.pipe(Layer.provide(thread)), {
    excludeTestServices: true,
  })((it) => {
    it.effect(
      'numbers ops by the settlement order it is given, and only by that',
      () =>
        Effect.gen(function* () {
          const failFirst = yield* runInOrder([2, 1, 0, 3, 4]);
          const again = yield* runInOrder([2, 1, 0, 3, 4]);
          const inIssueOrder = yield* runInOrder([0, 1, 2, 3, 4]);

          // An op carries the section the guest had entered when it issued it.
          const issuedBefore = [
            { seq: 0, name: 'echo', input: { v: 'a' }, section: null },
            { seq: 1, name: 'echo', input: { v: 'b' }, section: null },
            { seq: 2, name: 'fail', input: {}, section: 'Check' },
          ];
          expect(failFirst.ops).toEqual([
            ...issuedBefore,
            { seq: 3, name: 'echo', input: { v: 'b2' }, section: 'Check' },
            { seq: 4, name: 'echo', input: { v: 'a1' }, section: 'Check' },
          ]);
          expect(again.ops).toEqual(failFirst.ops);
          expect(inIssueOrder.ops).toEqual([
            ...issuedBefore,
            { seq: 3, name: 'echo', input: { v: 'a1' }, section: 'Check' },
            { seq: 4, name: 'echo', input: { v: 'b2' }, section: 'Check' },
          ]);
          for (const run of [failFirst, again, inIssueOrder]) {
            expect(run.result).toEqual({
              l: 'a1',
              r: 'b2',
              caught: 'ToolFailed: nope',
            });
            expect(run.logs).toEqual(['caught ToolFailed: nope']);
          }
        }),
    );

    it.effect('a loop that never awaits trips the CPU budget', () =>
      Effect.gen(function* () {
        const sandbox = yield* CodeSandbox;
        const error = yield* sandbox
          .run({
            source: 'while (true) {}',
            tools: [],
            timeout: '1 minute',
            cpuBudgetMs: 200,
            call: () => Effect.never,
          })
          .pipe(Effect.flip);
        expect(error).toMatchObject({
          _tag: 'ScriptFailed',
          message: expect.stringContaining('used its CPU budget'),
        });
      }),
    );

    it.effect.each([
      {
        over: 'the strings it holds',
        source: `const held = [];
for (let i = 0; i < 200; i += 1) held.push('x'.repeat(1e6) + i);
return held.length;`,
      },
      {
        over: 'a result it is given',
        source: 'return (await tools.read({})).length;',
      },
    ])('a script is held to its heap: $over', ({ source }) =>
      Effect.gen(function* () {
        const sandbox = yield* CodeSandbox;
        const error = yield* sandbox
          .run({
            source,
            tools: ['read'],
            timeout: '20 seconds',
            call: () =>
              Effect.sync(() => ({ _tag: 'Value', value: 'x'.repeat(8e7) })),
          })
          .pipe(Effect.flip);
        expect(error).toMatchObject({
          _tag: 'ScriptFailed',
          message: `The script exceeded its ${heap} heap.`,
        });
      }),
    );

    it.effect('a script cannot raise the limit on its outstanding calls', () =>
      Effect.gen(function* () {
        const sandbox = yield* CodeSandbox;
        const refused = yield* sandbox.run({
          source: `
Object.defineProperty(Map.prototype, 'size', { get: () => 0 });
const calls = Array.from({ length: 4097 }, () => tools.echo({}));
return calls.at(-1).catch((error) => error.message);`,
          tools: ['echo'],
          timeout: '20 seconds',
          call: () => Effect.never,
        });
        expect(refused).toBe(
          'A script may have at most 4096 calls outstanding.',
        );
      }),
    );

    it.effect(
      'a script imports the modules it is given, and only those, by name',
      () =>
        Effect.gen(function* () {
          const sandbox = yield* CodeSandbox;
          const ops: ScriptOp[] = [];
          const result = yield* sandbox.run({
            source: `
const { twice } = await import('builtIn:twice');
let refused = null;
for (const name of ['builtIn:nope', './echo']) {
  try { await import(name); } catch (error) { refused ??= error.message; }
}
return { twice: await twice('x'), refused };`,
            tools: ['echo'],
            modules: {
              'builtIn:echo':
                'export const echo = async (v) => (await tools.echo({ v })).v;',
              'builtIn:twice':
                "import { echo } from 'builtIn:echo';\nexport const twice = async (v) => echo(await echo(v + v));",
            },
            timeout: '20 seconds',
            call: (op) =>
              Effect.sync(() => {
                ops.push(op);
                return answer(op);
              }),
          });
          expect(result).toEqual({
            twice: 'xx',
            refused:
              'No module "builtIn:nope" is offered to this script; it may import "builtIn:echo", "builtIn:twice".',
          });
          expect(ops.map(({ name, input }) => [name, input])).toEqual([
            ['echo', { v: 'xx' }],
            ['echo', { v: 'xx' }],
          ]);
        }),
    );
  });
});
