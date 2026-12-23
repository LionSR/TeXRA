// The code sandbox worker entry. One worker runs one script in a fresh
// QuickJS runtime, off the host thread, so a guest loop that never yields
// holds this thread and not the extension host or the TUI. Every host bundles
// this file as text and starts it with `eval: true` (see
// `scripts/code-sandbox-worker.mjs`), so no host resolves a worker path.
//
// The realm advances only inside a step: the first evaluates the script, and
// each later one delivers one result. A step then drains QuickJS's job
// queue to quiescence and reports the ops the guest issued meanwhile. There
// are no timers: nothing finishes except a host delivery.

import { workerData } from 'node:worker_threads';

import * as NodeRuntime from '@effect/platform-node/NodeRuntime';
import * as NodeWorkerRunner from '@effect/platform-node/NodeWorkerRunner';
import quickJsReleaseVariant from '@jitl/quickjs-wasmfile-release-sync';
import { Deferred, Effect, Result, Schema, type Scope } from 'effect';
import { WorkerRunnerPlatform } from 'effect/workers/WorkerRunner';
import {
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSSyncVariant,
  newQuickJSWASMModuleFromVariant,
  newVariant,
} from 'quickjs-emscripten-core';

import { ensureError } from '@utils/errors/errorMessage';
import { truncateSummary } from '@utils/text/stringUtils';

import {
  MAX_FANOUT,
  MAX_OUTSTANDING_TEXT,
  QUICKJS_MEMORY_LIMIT_BYTES,
  QUICKJS_STACK_LIMIT_BYTES,
  RUN_LOG_MAX_LINE_LENGTH,
  RUN_LOG_MAX_LINES,
} from './limits';
import BRIDGE from './bridge.js?raw';
import {
  ResultMessageSchema,
  type StepReportWire,
  ThrownFields,
  type WorkerInput,
  WorkerInputSchema,
} from './protocol';

type ScriptEndWire = NonNullable<StepReportWire['end']>;

/** The worker cannot run its script: QuickJS did not start, or the host
 *  sent a message that fails its decode. */
class SandboxWorkerFailed extends Schema.TaggedError<SandboxWorkerFailed>()(
  'SandboxWorkerFailed',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/** A QuickJS throw while the realm opens, carrying its own message. */
const realmFailure = (cause: unknown): SandboxWorkerFailed =>
  new SandboxWorkerFailed({ message: ensureError(cause).message, cause });

const WASM_PAGE_BYTES = 64 * 1024;
/** The memory QuickJS is compiled to start with; it links to no less. */
const QUICKJS_INITIAL_PAGES = 256;

/**
 * QuickJS in a memory that cannot grow past the script's heap limit. Its own
 * limit (`memoryLimitBytes`) bounds nothing here: compiled to WebAssembly, it
 * counts eight bytes for an allocation of any size.
 */
const quickJsVariant = (wasmModule: WebAssembly.Module): QuickJSSyncVariant => {
  const variant = newVariant(quickJsReleaseVariant, {
    wasmModule,
    wasmMemory: new WebAssembly.Memory({
      initial: QUICKJS_INITIAL_PAGES,
      maximum: QUICKJS_MEMORY_LIMIT_BYTES / WASM_PAGE_BYTES,
    }),
  });
  return {
    ...variant,
    importFFI: async () => {
      const QuickJsFfi = await variant.importFFI();
      return class extends QuickJsFfi {
        constructor(module: ConstructorParameters<typeof QuickJsFfi>[0]) {
          super(module);
          // The bindings write the text they hand the realm at the address
          // `_malloc` returns without looking at it. With no memory left that
          // is 0, where QuickJS keeps its own data.
          const malloc = module._malloc;
          module._malloc = (size) => {
            const address = malloc(size);
            if (address === 0) throw outOfMemory();
            return address;
          };
        }
      };
    },
  };
};

/** What the script's source is wrapped in; it shares the first line. */
const SCRIPT_PREFIX = '(async () => {';

/** A syntax error's message with where in the script it is: QuickJS puts
 *  the position in the stack (`at script.js:L:C`), not the message. A
 *  static `import`, which a function body cannot hold, is told the form a
 *  script imports with. */
function withLocation(
  message: string,
  stack: string | undefined,
  source: string,
): string {
  const at = /script\.js:(\d+):(\d+)/.exec(stack ?? '');
  if (at === null) return message;
  const line = Number(at[1]);
  const column = Number(at[2]) - (line === 1 ? SCRIPT_PREFIX.length : 0);
  const before = (source.split('\n')[line - 1] ?? '').slice(0, column - 1);
  const hint = /\bimport\s*$/.test(before)
    ? "; a script imports a module as `const { name } = await import('specifier')`"
    : '';
  return `${message} (line ${line}, column ${Math.max(1, column)})${hint}`;
}

/**
 * How a value thrown out of the realm ends the script: the guest's own
 * rejection (as the bridge describes it), an error QuickJS hands the host, or
 * a host error from the QuickJS API itself. Anything else ends the script as
 * an `Error` carrying its text.
 */
function endFromThrown(thrown: unknown): ScriptEndWire {
  const parsed = Schema.decodeUnknownResult(Schema.Struct(ThrownFields))(
    thrown,
  );
  const error = Result.isSuccess(parsed)
    ? parsed.success
    : { name: 'Error', message: String(thrown) };
  return isOutOfMemory(error)
    ? { _tag: 'MemoryExhausted' }
    : { _tag: 'Threw', ...error };
}

/** QuickJS reports that an allocation failed only as this error. */
const OUT_OF_MEMORY = { name: 'InternalError', message: 'out of memory' };

const outOfMemory = (): Error =>
  Object.assign(new Error(OUT_OF_MEMORY.message), { name: OUT_OF_MEMORY.name });

function isOutOfMemory(thrown: { name: string; message: string }): boolean {
  return (
    thrown.name === OUT_OF_MEMORY.name &&
    thrown.message === OUT_OF_MEMORY.message
  );
}

interface Realm {
  /** Evaluate the script and run it to its first wait. */
  readonly begin: () => StepReportWire;
  /** Deliver one result and run the realm to its next wait. */
  readonly deliver: (
    message: typeof ResultMessageSchema.Type,
  ) => StepReportWire;
}

const openRealm = Effect.fn('worker.openRealm')(function* (
  input: WorkerInput,
): Effect.fn.Return<Realm, SandboxWorkerFailed, Scope.Scope> {
  const quickJs = yield* Effect.tryPromise({
    try: () => newQuickJSWASMModuleFromVariant(quickJsVariant(input.wasm)),
    catch: realmFailure,
  });
  const interrupt = new Int32Array(input.interrupt);
  let cpuUsedMs = 0;
  let stepStartedAt: number | undefined;
  let cpuExhausted = false;
  const runtime = yield* Effect.acquireRelease(
    Effect.try({
      try: () =>
        quickJs.newRuntime({
          maxStackSizeBytes: QUICKJS_STACK_LIMIT_BYTES,
          interruptHandler: () => {
            if (Atomics.load(interrupt, 0) !== 0) return true;
            if (stepStartedAt === undefined) return false;
            cpuExhausted ||=
              cpuUsedMs + performance.now() - stepStartedAt >=
              input.cpuBudgetMs;
            return cpuExhausted;
          },
        }),
      catch: realmFailure,
    }),
    (runtime) => Effect.sync(() => runtime.dispose()),
  );
  // A specifier names a module whole: one the host passed loads, any
  // other (a relative path included) rejects the import. The specifier
  // is looked up as written: QuickJS's own normalizer would resolve a
  // relative one against the importer first, so `./builtIn:name` would
  // load `builtIn:name`.
  const offered = Object.keys(input.modules).map((name) => `"${name}"`);
  runtime.setModuleLoader(
    (name) => {
      const source = Object.hasOwn(input.modules, name)
        ? input.modules[name]
        : undefined;
      return (
        source ?? {
          error: new Error(
            `No module "${name}" is offered to this script; it may import ${offered.length === 0 ? 'none' : offered.join(', ')}.`,
          ),
        }
      );
    },
    (_importer, specifier) => specifier,
  );
  const context = yield* Effect.acquireRelease(
    Effect.try({ try: () => runtime.newContext(), catch: realmFailure }),
    (context) => Effect.sync(() => context.dispose()),
  );

  // What the current step collects; reset as each report is taken.
  let ops: StepReportWire['ops'][number][] = [];
  let logs: string[] = [];
  let logsDropped = 0;
  let end: ScriptEndWire | undefined;
  let nextSeq = 0;
  /** The characters each unanswered op holds, and their sum. */
  const outstanding = new Map<number, number>();
  let outstandingText = 0;

  yield* Effect.try({
    try: () => {
      defineHostFunction(context, '__csIssue', (name, json, section) => {
        const text = context.getString(json);
        const title =
          context.typeof(section) === 'string'
            ? context.getString(section)
            : null;
        const size = text.length + (title?.length ?? 0);
        if (outstanding.size >= MAX_FANOUT)
          throw new Error(
            `A script may have at most ${MAX_FANOUT} calls outstanding.`,
          );
        if (outstandingText + size > MAX_OUTSTANDING_TEXT)
          throw new Error(
            `The inputs and sections of a script's outstanding calls may hold at most ${MAX_OUTSTANDING_TEXT} characters in all.`,
          );
        const seq = nextSeq++;
        outstanding.set(seq, size);
        outstandingText += size;
        ops.push({
          seq,
          name: context.getString(name),
          input: text,
          section: title,
        });
        return context.newNumber(seq);
      });
      defineHostFunction(context, '__csLog', (text) => {
        logs.push(
          truncateSummary(context.getString(text), RUN_LOG_MAX_LINE_LENGTH),
        );
        if (logs.length > RUN_LOG_MAX_LINES) {
          logs.shift();
          logsDropped += 1;
        }
        return undefined;
      });
      defineHostFunction(context, '__csDone', (ok, payload) => {
        const json =
          context.typeof(payload) === 'string'
            ? context.getString(payload)
            : undefined;
        end ??= context.dump(ok)
          ? { _tag: 'Returned', value: json }
          : endFromThrown(JSON.parse(json ?? 'null'));
        return undefined;
      });
      const config = context.newString(
        JSON.stringify({
          tools: input.tools,
          globals: input.globals,
          inputs: input.inputs,
        }),
      );
      context.setProp(context.global, '__csConfig', config);
      config.dispose();
    },
    catch: realmFailure,
  });
  const bridge = yield* Effect.acquireRelease(
    Effect.try({
      try: () => evaluate(context, BRIDGE, 'sandbox-bridge.js'),
      catch: realmFailure,
    }),
    (handle) => Effect.sync(() => handle.dispose()),
  );
  const start = yield* Effect.acquireRelease(
    Effect.sync(() => context.getProp(bridge, 'start')),
    (handle) => Effect.sync(() => handle.dispose()),
  );
  const deliver = yield* Effect.acquireRelease(
    Effect.sync(() => context.getProp(bridge, 'deliver')),
    (handle) => Effect.sync(() => handle.dispose()),
  );

  /** Run `body` and the job queue it leaves, then take the step's report. */
  const step = (body: () => void): StepReportWire => {
    stepStartedAt = performance.now();
    try {
      body();
      const drained = runtime.executePendingJobs();
      if (drained.error) {
        const thrown: unknown = context.dump(drained.error);
        drained.error.dispose();
        end ??= endFromThrown(thrown);
      }
    } catch (error) {
      end ??= endFromThrown(error);
    } finally {
      cpuUsedMs += performance.now() - stepStartedAt;
      stepStartedAt = undefined;
    }
    if (cpuExhausted) end = { _tag: 'CpuExhausted' };
    const report: StepReportWire = {
      ops,
      logs,
      logsDropped,
      ...(end ? { end } : {}),
    };
    ops = [];
    logs = [];
    logsDropped = 0;
    return report;
  };

  /** Call a bridge function; a value it throws becomes the script's end. */
  const callBridge = (fn: QuickJSHandle, ...args: QuickJSHandle[]): void => {
    const result = context.callFunction(fn, context.undefined, ...args);
    for (const arg of args) arg.dispose();
    if (result.error) {
      const thrown: unknown = context.dump(result.error);
      result.error.dispose();
      end ??= endFromThrown(thrown);
      return;
    }
    result.value.dispose();
  };

  return {
    begin: () =>
      step(() => {
        // The prefix shares the script's first line, so reported line
        // numbers match the script as written.
        const body = context.evalCode(
          `${SCRIPT_PREFIX}${input.source}\n})`,
          'script.js',
          { type: 'global', strict: true },
        );
        if (body.error) {
          const thrown = endFromThrown(context.dump(body.error));
          body.error.dispose();
          end ??=
            thrown._tag === 'Threw' && thrown.name === 'SyntaxError'
              ? {
                  _tag: 'SyntaxError',
                  message: withLocation(
                    thrown.message,
                    thrown.stack,
                    input.source,
                  ),
                }
              : thrown;
          return;
        }
        callBridge(start, body.value);
      }),
    deliver: (message) =>
      step(() => {
        outstandingText -= outstanding.get(message.seq) ?? 0;
        outstanding.delete(message.seq);
        // A failure crosses as `{ name, message }` JSON; a value with no
        // JSON text resolves as undefined.
        const payload = message.ok
          ? message.json
          : JSON.stringify({ name: message.name, message: message.message });
        callBridge(
          deliver,
          context.newNumber(message.seq),
          message.ok ? context.true : context.false,
          payload === undefined
            ? context.undefined
            : context.newString(payload),
        );
      }),
  } satisfies Realm;
});

function defineHostFunction(
  context: QuickJSContext,
  name: string,
  fn: (...args: QuickJSHandle[]) => QuickJSHandle | undefined,
): void {
  const handle = context.newFunction(name, fn);
  context.setProp(context.global, name, handle);
  handle.dispose();
}

function evaluate(
  context: QuickJSContext,
  source: string,
  filename: string,
): QuickJSHandle {
  return context.unwrapResult(
    context.evalCode(source, filename, { type: 'global', strict: true }),
  );
}

const program = Effect.gen(function* () {
  const input =
    yield* Schema.decodeUnknownEffect(WorkerInputSchema)(workerData);
  const realm = yield* openRealm(input);
  const runner = yield* (yield* WorkerRunnerPlatform).start<
    StepReportWire,
    unknown
  >();
  // A host message that fails its decode ends the worker, which the host
  // sees as the sandbox going away.
  const fatal = yield* Deferred.make<never, SandboxWorkerFailed>();
  yield* runner.send(0, realm.begin());
  yield* Effect.raceFirst(
    runner.run((_port, raw) => {
      const message = Schema.decodeUnknownResult(ResultMessageSchema)(raw);
      return Result.isSuccess(message)
        ? runner.send(0, realm.deliver(message.success))
        : Deferred.fail(
            fatal,
            new SandboxWorkerFailed({
              message: `Code sandbox worker received a malformed message: ${message.failure.message}`,
            }),
          );
    }),
    Deferred.await(fatal),
  );
}).pipe(Effect.scoped, Effect.provide(NodeWorkerRunner.layer));

// Worker entry: no process runtime exists in the worker.
NodeRuntime.runMain(program);
