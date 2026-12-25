// The code sandbox: runs one guest script in a fresh QuickJS runtime, and
// resolves every `await tools.<name>(args)` the script makes through a handler
// the caller supplies.

import {
  Cause,
  Context,
  Duration,
  Effect,
  FiberSet,
  Layer,
  Queue,
  Schema,
} from 'effect';

import { formatBytes } from '@utils/text/stringUtils';

import { GUEST_CPU_BUDGET_MS, MAX_FANOUT } from './limits';
import type { ResultMessage, ScriptEnd, StepReport } from './protocol';
import { type SandboxUnavailable, ScriptThread } from './scriptThread';

/**
 * The script ended without its value: it does not parse, it threw, it
 * awaits a promise nothing will finish, or it ran out of CPU, heap or time.
 * `message` says which, in the words the script's author reads.
 */
class ScriptFailed extends Schema.TaggedError<ScriptFailed>()('ScriptFailed', {
  message: Schema.String,
}) {}

type ScriptError = ScriptFailed | SandboxUnavailable;

/** One call the guest issued, numbered in issue order from 0, as its step
 *  report decodes it. */
export type ScriptOp = StepReport['ops'][number];

/** How a call finishes: a JSON value, or an error the guest's `await` throws. */
export type ScriptOpResult =
  | { readonly _tag: 'Value'; readonly value: unknown }
  | {
      readonly _tag: 'Failure';
      readonly name: string;
      readonly message: string;
    };

interface ScriptRequest<E, R> {
  readonly source: string;
  /**
   * The names the realm installs as `tools.<name>`: data the caller takes
   * from the step's pinned registry snapshot, never a live catalog.
   */
  readonly tools: ReadonlyArray<string>;
  /**
   * The tools that are also global functions, each with the field its first
   * argument fills: `name(first, opts)` issues the op of
   * `tools.name({ ...opts, [field]: first })`.
   */
  readonly toolGlobals?: Readonly<Record<string, string>>;
  /**
   * The host functions the realm installs as globals: `name(...args)` issues
   * an op named `name()`, which no tool name can be, with the argument list
   * as its input, and finishes as a tool call does.
   */
  readonly globals?: ReadonlyArray<string>;
  /** Text the script reads as `inputs.<name>`, exactly as given. */
  readonly inputs?: Readonly<Record<string, string>>;
  /** The modules the script may `import()`, JavaScript module source by
   *  specifier: data the caller pinned. */
  readonly modules?: Readonly<Record<string, string>>;
  /**
   * Resolves one issued call. Each runs on its own fiber, and is interrupted
   * if the script ends first (the caller then records it as stopped, once
   * `run` has returned). Results reach the realm one at a time, in the order
   * these effects complete. A failure is not the guest's to catch: it ends
   * the script with it.
   */
  readonly call: (op: ScriptOp) => Effect.Effect<ScriptOpResult, E, R>;
  /**
   * Each step's newly logged lines, each collapsed to one line of at most
   * 500 characters, and how many lines past the realm's per-step bound the
   * step dropped before them.
   */
  readonly onLog?: (
    lines: ReadonlyArray<string>,
    dropped: number,
  ) => Effect.Effect<void>;
  /** The wall deadline for the whole script, host waits included. */
  readonly timeout: Duration.Input;
  /** Guest CPU budget; defaults to {@link GUEST_CPU_BUDGET_MS}. */
  readonly cpuBudgetMs?: number;
}

/** How many guest stack frames a script's throw keeps. */
const FAULT_FRAMES = 3;

/** A throw out of the script, with the guest's own frames: those in the
 *  script (the realm evaluates it as `script.js`) or in a module it
 *  imported, by its specifier; the realm's bridge and natives locate
 *  nothing. */
const thrown = (
  name: string,
  message: string,
  stack: string | undefined,
  modules: readonly string[],
): ScriptFailed =>
  new ScriptFailed({
    message: [
      `The script threw ${name}: ${message}`,
      ...(stack ?? '')
        .split('\n')
        .map((line) => line.trim())
        .filter(
          (line) =>
            line.startsWith('at ') &&
            ['script.js', ...modules].some((file) => line.includes(file)),
        )
        .slice(0, FAULT_FRAMES),
    ].join('\n    '),
  });

const endToResult = (
  end: ScriptEnd,
  heapBytes: number,
  modules: readonly string[],
): Effect.Effect<unknown, ScriptError> => {
  switch (end._tag) {
    case 'Returned':
      return Effect.succeed(end.value);
    case 'Threw':
      return Effect.fail(thrown(end.name, end.message, end.stack, modules));
    case 'SyntaxError':
      return Effect.fail(
        new ScriptFailed({
          message: `The script does not parse: ${end.message}`,
        }),
      );
    case 'CpuExhausted':
      return Effect.fail(
        new ScriptFailed({
          message:
            'The script used its CPU budget; look for a loop that never awaits.',
        }),
      );
    case 'MemoryExhausted':
      return Effect.fail(
        new ScriptFailed({
          message: `The script exceeded its ${formatBytes(heapBytes)} heap.`,
        }),
      );
  }
};

const toResultMessage = (seq: number, result: ScriptOpResult): ResultMessage =>
  result._tag === 'Value'
    ? {
        seq,
        ok: true,
        ...(result.value === undefined
          ? {}
          : { json: JSON.stringify(result.value) }),
      }
    : {
        seq,
        ok: false,
        name: result.name,
        message: result.message,
      };

const make = Effect.gen(function* () {
  const thread = yield* ScriptThread;

  const run = <E, R>(
    request: ScriptRequest<E, R>,
  ): Effect.Effect<unknown, ScriptError | E, R> => {
    const timeout = Duration.fromInputUnsafe(request.timeout);
    return Effect.gen(function* () {
      const modules = { ...request.modules };
      const script = yield* thread.open({
        source: request.source,
        tools: [...request.tools],
        toolGlobals: { ...request.toolGlobals },
        globals: [...(request.globals ?? [])],
        inputs: { ...request.inputs },
        modules,
        cpuBudgetMs: request.cpuBudgetMs ?? GUEST_CPU_BUDGET_MS,
      });
      const calls = yield* FiberSet.make<void, never>();
      // Each call finishes once and the realm caps the calls outstanding at
      // `MAX_FANOUT`, so no offer here ever waits.
      const results = yield* Queue.bounded<ResultMessage, E>(MAX_FANOUT);

      let open = 0;
      let report = yield* script.begin;
      for (;;) {
        if (
          request.onLog !== undefined &&
          (report.logs.length > 0 || report.logsDropped > 0)
        )
          yield* request.onLog(report.logs, report.logsDropped);
        for (const op of report.ops) {
          open += 1;
          yield* FiberSet.run(
            calls,
            request.call(op).pipe(
              Effect.flatMap((result) =>
                Queue.offer(results, toResultMessage(op.seq, result)),
              ),
              // A call that fails, or dies (its value will not serialize,
              // say), fails the queue the loop takes from, so the run ends
              // with that cause rather than waiting out its deadline.
              Effect.catchCause((cause) =>
                Cause.hasInterruptsOnly(cause)
                  ? Effect.void
                  : Queue.failCause(results, cause),
              ),
              Effect.asVoid,
            ),
          );
        }
        if (report.end)
          return yield* endToResult(
            report.end,
            thread.heapBytes,
            Object.keys(modules),
          );
        if (open === 0)
          return yield* thrown(
            'ScriptStalled',
            'The script awaits a promise that no tool call will resolve.',
            undefined,
            [],
          );
        const next = yield* Queue.take(results);
        open -= 1;
        report = yield* script.deliver(next);
      }
    }).pipe(
      Effect.scoped,
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () =>
          Effect.fail(
            new ScriptFailed({
              message: `The script did not finish within ${Duration.format(timeout)}.`,
            }),
          ),
      }),
    );
  };

  return { run };
});

/**
 * Runs guest scripts. A script is the body of an async function; it calls
 * the host as `await tools.<name>(args)`, logs with `console.log`, loads
 * the modules it is given with `await import(specifier)`, and `return`s its
 * result. It has no timers: nothing finishes but a host delivery.
 */
export class CodeSandbox extends Context.Service<
  CodeSandbox,
  {
    readonly run: <E, R>(
      request: ScriptRequest<E, R>,
    ) => Effect.Effect<unknown, ScriptError | E, R>;
  }
>()('@texra-ai/worldline/agent/CodeSandbox') {
  static readonly layer: Layer.Layer<CodeSandbox, never, ScriptThread> =
    Layer.effect(CodeSandbox)(make);
}
