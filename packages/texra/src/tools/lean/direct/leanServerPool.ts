/**
 * The {@link LeanLanguageServices} over `lake env lean --server`. The process
 * shares one server per Lake root. A TeXRA project can issue commands only
 * for roots its runs or calls hold, even when the server itself has stopped.
 *
 * Each root starts and replaces its server under its own lock. The last
 * project to release a root stops its server. Closing the process layer
 * stops them all. Nothing is spawned until a Lean tool is invoked.
 */

// Node imports
import * as path from 'node:path';

// Third-party imports
import {
  Deferred,
  Effect,
  FileSystem,
  Iterable,
  Layer,
  Option,
  Predicate,
  RcMap,
  Result,
  Schema,
  Scope,
  ScopedRef,
  Semaphore,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process';

// Local imports
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { pathExists } from '@texra-ai/worldline/node';
import {
  causeChain,
  formatResultCount,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';

import { runLakeCommand } from './lakeCommands';
import { makeLeanServer, type LeanServer } from './leanServer';
import { LeanLanguageServices, type LeanRun } from '../leanLanguageServices';
import {
  LEAN_INSPECTIONS,
  LeanFailed,
  type LeanInspection,
  type LeanProjectCommand,
} from '../leanTypes';
import type { LeanServerInfo } from '../leanServerInfo';

const LOG_CHANNEL = 'lean.direct';

/**
 * Lake arguments for project commands that fan out across the project's roots.
 * The server commands (restart_server, stop_server) have own branches.
 */
const LAKE_PROJECT_ARGS = {
  build: ['build'],
  clean: ['clean'],
  fetch_cache: ['exe', 'cache', 'get'],
} satisfies Partial<Record<LeanProjectCommand, readonly string[]>>;

/**
 * What a held root's server is now: starting, started (it may have ended
 * since), failed to start, or stopped by `stop_server`. Each but `started`
 * is the root's dashboard line as it stands.
 */
type Current =
  | { readonly status: 'starting' }
  | { readonly status: 'stopped' }
  | { readonly status: 'error'; readonly errorMessage: string }
  | { readonly status: 'started'; readonly server: LeanServer };

const STARTING: Current = Object.freeze({ status: 'starting' });
const STOPPED: Current = Object.freeze({ status: 'stopped' });

/**
 * A root while a run or a call holds it. `current` owns its server's scope:
 * a replacement closes the server it replaces. Only a holder of `lock` reads
 * whether the server still runs and replaces it, so two calls that meet an
 * ended server start one between them.
 */
interface Slot {
  readonly lock: Semaphore.Semaphore;
  readonly current: ScopedRef.ScopedRef<Current>;
  readonly runs: WeakSet<Scope.Scope>;
}

interface ProjectRoot {
  readonly project: string;
  readonly root: string;
}

const make = Effect.fn('LeanServerPool.make')(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // No idle time-to-live: a root is let go as soon as its last holder ends.
  // A slot starts stopped: holding a root (a Lake command does only that)
  // starts no server, and `serve` marks the slot starting when it starts one.
  const slots = yield* RcMap.make({
    lookup: (_root: string): Effect.Effect<Slot, never, Scope.Scope> =>
      Effect.all({
        lock: Semaphore.make(1),
        current: ScopedRef.make<Current>(() => STOPPED),
        runs: Effect.sync(() => new WeakSet<Scope.Scope>()),
      }),
  });

  // Two projects can use the same Lake root. Each releases its own access
  // when its last run and call finish, even if the other keeps the server.
  const projectRoots = yield* RcMap.make({
    lookup: ({ root }: ProjectRoot) => RcMap.get(slots, root),
  });

  /** The call already holds this entry. A run belongs to one project and
   *  needs only one finalizer per root, however many calls it makes. */
  const holdForRun = Effect.fnUntraced(function* (
    run: LeanRun,
    root: string,
    slot: Slot,
  ) {
    if (slot.runs.has(run.scope)) return;
    slot.runs.add(run.scope);
    yield* RcMap.get(projectRoots, { project: run.project, root }).pipe(
      Scope.provide(run.scope),
    );
  }, Effect.uninterruptible);

  /** Pin existing roots for this call. A root released during selection
   *  must not be opened again by a command without a file. */
  const inProject = Effect.fnUntraced(function* (project: string) {
    const held = [];
    for (const key of [...(yield* RcMap.keys(projectRoots))]) {
      if (key.project !== project) continue;
      const slot = yield* RcMap.getOption(projectRoots, key);
      if (Option.isSome(slot)) held.push({ root: key.root, slot: slot.value });
    }
    return held;
  });

  /** Set what the slot holds, closing the server it held. */
  const set = (slot: Slot, next: Current) =>
    ScopedRef.set(slot.current, Effect.succeed(next));

  /** Stop the slot's server now, whoever holds the root. */
  const stop = (slot: Slot) => slot.lock.withPermit(set(slot, STOPPED));

  /**
   * The slot's running server, started when there is none: on first use,
   * after a crash, a failed start or a stop, or on every call with
   * `restart`. The server it replaces stops before the new one starts. A
   * failed start stays the slot's line until the next attempt.
   */
  const serve = (root: string, slot: Slot, restart: boolean) =>
    slot.lock.withPermit(
      Effect.gen(function* () {
        const current = yield* ScopedRef.get(slot.current);
        if (
          !restart &&
          current.status === 'started' &&
          (yield* current.server.info).status === 'running'
        )
          return current.server;
        yield* set(slot, STARTING);
        const start = makeLeanServer(root).pipe(
          Effect.map((server): Current => ({ status: 'started', server })),
          // A stopped run does not wait out the handshake.
          Effect.interruptible,
          Effect.provideService(
            ChildProcessSpawner.ChildProcessSpawner,
            spawner,
          ),
          Effect.provideService(FileSystem.FileSystem, fs),
        );
        yield* ScopedRef.set(slot.current, start).pipe(
          Effect.tapError((error) =>
            set(slot, { status: 'error', errorMessage: error.message }),
          ),
          Effect.onInterrupt(() => set(slot, STOPPED)),
        );
        // The lock is held, so the slot read back holds the start just made.
        const started = yield* ScopedRef.get(slot.current);
        if (started.status !== 'started')
          return yield* Effect.die('the Lean server just started is gone');
        return started.server;
      }),
    );

  /**
   * If the file table is full, stop the project's other servers and retry
   * once. Every start comes through here for the same setup advice.
   */
  const serveWithRetry = Effect.fn('LeanServerPool.serveWithRetry')(function* (
    project: string,
    root: string,
    slot: Slot,
    restart = false,
  ) {
    return yield* serve(root, slot, restart).pipe(
      Effect.catchIf(
        (error) => isFileTableExhausted(error),
        Effect.fnUntraced(function* (error: LeanFailed) {
          const others = (yield* inProject(project)).filter(
            (held) =>
              held.root !== root &&
              ScopedRef.getUnsafe(held.slot.current).status === 'started',
          );
          if (others.length === 0) return yield* error;
          yield* Effect.logWarning(
            `Lean spawn hit a full file table; stopping this project's other servers and retrying (${toErrorMessage(error)})`,
          ).pipe(withLogChannel(LOG_CHANNEL));
          yield* Effect.forEach(others, (held) => stop(held.slot), {
            concurrency: 'unbounded',
            discard: true,
          });
          return yield* serve(root, slot, false);
        }, Effect.scoped),
      ),
      // A server that did not start says what to install: a missing
      // toolchain is the usual cause.
      Effect.mapError(
        (error) =>
          new LeanFailed({
            message: `${error.message}\n\nInstall elan so that \`lake\` is on PATH (https://leanprover-community.github.io/install/).`,
            cause: error,
          }),
      ),
    );
  });

  const requireRoot = Effect.fn('LeanServerPool.requireRoot')(function* (
    filePath: string,
  ) {
    const absolute = path.resolve(filePath);
    const root = yield* resolveWorkspaceRoot(fs, absolute).pipe(
      Effect.mapError(
        (error) =>
          new LeanFailed({
            message: `Could not read the folders above ${absolute}: ${error.message}`,
            cause: error,
          }),
      ),
    );
    if (!root) {
      return yield* new LeanFailed({
        message: `No Lean project found for ${absolute}. Lake projects need a lakefile.lean or lakefile.toml in an ancestor directory.`,
      });
    }
    return { root, absolute };
  });

  /**
   * Run `use` on the file's server with the file's resolved absolute path,
   * held for both the call and the run.
   */
  const withServer = <A>(
    filePath: string,
    run: LeanRun,
    use: (server: LeanServer, absolute: string) => Effect.Effect<A, LeanFailed>,
  ) =>
    Effect.gen(function* () {
      const { root, absolute } = yield* requireRoot(filePath);
      const slot = yield* RcMap.get(projectRoots, {
        project: run.project,
        root,
      });
      yield* holdForRun(run, root, slot);
      const server = yield* serveWithRetry(run.project, root, slot);
      return yield* use(server, absolute);
    }).pipe(Effect.scoped);

  const runLake = Effect.fn('LeanServerPool.runLake')(function* (
    roots: ReadonlyArray<string>,
    args: readonly string[],
  ) {
    if (roots.length === 0) {
      return yield* new LeanFailed({
        message: `No Lean project session active. Run a Lean tool against a file in your project first, then retry "${args.join(' ')}".`,
      });
    }
    // The command already holds these roots. A build needs no server.
    const results = yield* Effect.forEach(
      roots,
      (root) =>
        runLakeCommand(root, args).pipe(
          Effect.provideService(
            ChildProcessSpawner.ChildProcessSpawner,
            spawner,
          ),
        ),
      { concurrency: 'unbounded' },
    );
    const failed = results.filter((r) => !r.success);
    if (failed.length > 0) {
      return yield* new LeanFailed({
        message: `lake ${args.join(' ')} failed in ${formatResultCount(failed.length, 'workspace')}:\n${failed
          .map(
            ({ stderr, stdout, end }) =>
              stderr ||
              stdout ||
              // A command that printed nothing still says why it failed.
              (end._tag === 'Exited'
                ? `lake exited with code ${end.code}: lake ${args.join(' ')}`
                : ''),
          )
          .join('\n---\n')}`,
      });
    }
  });

  const executeProjectCommand = Effect.fn(
    'LeanServerPool.executeProjectCommand',
  )(function* (command: LeanProjectCommand, run: LeanRun) {
    const held = yield* inProject(run.project);
    if (command !== 'stop_server') {
      for (const { root, slot } of held) yield* holdForRun(run, root, slot);
    }
    switch (command) {
      case 'restart_server': {
        if (held.length === 0) {
          return yield* new LeanFailed({
            message: 'No Lean server running to restart.',
          });
        }
        // Every root gets its restart attempt: a failing respawn must not
        // interrupt a sibling's. The first failure is reported once all finish.
        const restarts = yield* Effect.all(
          held.map(({ root, slot }) =>
            serveWithRetry(run.project, root, slot, true),
          ),
          { concurrency: 'unbounded', mode: 'result' },
        );
        yield* Effect.fromResult(Result.all(restarts));
        return;
      }
      case 'stop_server':
        yield* Effect.forEach(held, ({ slot }) => stop(slot), {
          concurrency: 'unbounded',
          discard: true,
        });
        return;
      // All three fan out one LAKE_PROJECT_ARGS set per root.
      case 'build':
      case 'clean':
      case 'fetch_cache':
        yield* runLake(
          held.map(({ root }) => root),
          LAKE_PROJECT_ARGS[command],
        );
        return;
    }
  }, Effect.scoped);

  const fetchDiagnosticsForFile = (file: string, run: LeanRun) =>
    withServer(file, run, (server, absolute) =>
      server.diagnostics(absolute),
    ).pipe(Effect.withSpan('LeanServerPool.fetchDiagnosticsForFile'));

  // Drop the cached open state and re-open with fresh contents.
  const restartFile = (filePath: string, run: LeanRun) =>
    withServer(filePath, run, (server, absolute) =>
      server.restartFile(absolute),
    ).pipe(Effect.withSpan('LeanServerPool.restartFile'));

  const inspect = <K extends LeanInspection>(
    kind: K,
    filePath: string,
    line: number,
    column: number,
    run: LeanRun,
  ) => {
    const { method, reply } = LEAN_INSPECTIONS[kind];
    return withServer(filePath, run, (server, absolute) =>
      server.requestElaborated(absolute, line, column, method),
    ).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.NullOr(reply))),
      Effect.catchTag('SchemaError', (error) =>
        Effect.fail(
          new LeanFailed({
            message: `Lean answered ${method} in an unexpected shape: ${error.message}`,
            cause: error,
          }),
        ),
      ),
      Effect.flatMap((data) =>
        data
          ? Effect.succeed(data)
          : Effect.fail(
              new LeanFailed({
                message: 'Lean returned no data for this position.',
              }),
            ),
      ),
      Effect.withSpan('LeanServerPool.inspect', {
        attributes: { method },
      }),
    );
  };

  /** Only the read-only dashboard lists servers across all projects. */
  const listServers = Effect.suspend(() => {
    const { state } = slots;
    if (state._tag === 'Closed') return Effect.succeed([]);
    return Effect.forEach([...state.map], ([root, entry]) =>
      Effect.flatMap(
        Deferred.await(entry.deferred),
        (slot): Effect.Effect<LeanServerInfo> => {
          const current = ScopedRef.getUnsafe(slot.current);
          return current.status === 'started'
            ? current.server.info
            : Effect.succeed({ workspaceRoot: root, ...current });
        },
      ),
    );
  });

  return LeanLanguageServices.of({
    listServers,
    fetchDiagnosticsForFile,
    restartFile,
    executeProjectCommand,
    inspect,
  });
});

/** The process or the system has no file descriptor left, at any link of
 *  the failure's cause chain. */
function isFileTableExhausted(error: unknown): boolean {
  return causeChain(error).some(
    (link) =>
      Predicate.hasProperty(link, 'code') &&
      (link.code === 'EMFILE' || link.code === 'ENFILE'),
  );
}

/** Walk up from the absolute `filePath` looking for a Lake project root. */
const resolveWorkspaceRoot = Effect.fn('LeanServerPool.resolveWorkspaceRoot')(
  function* (fs: FileSystem.FileSystem, filePath: string) {
    const start = path.dirname(filePath);
    const root = path.parse(start).root;
    const ancestors = Iterable.unfold<string | undefined, string>(
      start,
      (dir) =>
        dir === undefined
          ? Option.none()
          : Option.some([dir, dir === root ? undefined : path.dirname(dir)]),
    );
    const found = yield* Effect.findFirst(
      ancestors,
      Effect.fnUntraced(function* (dir) {
        // Both lakefiles are probed at once; the answer is read as the
        // sequential `lean || toml` would, so a failed `.toml` probe counts
        // only when there is no `lakefile.lean`.
        const [lean, toml] = yield* Effect.all(
          [
            pathExists(fs, path.join(dir, 'lakefile.lean')),
            pathExists(fs, path.join(dir, 'lakefile.toml')),
          ],
          { concurrency: 2, mode: 'result' },
        );
        return (
          (yield* Effect.fromResult(lean)) || (yield* Effect.fromResult(toml))
        );
      }),
    );
    return Option.getOrNull(found);
  },
);

/**
 * The port over servers spawned with `lake` from `PATH`. The process runtime
 * builds it once, over the process's `ChildProcessSpawner` and `FileSystem`.
 */
export const directLeanLanguageServices: Layer.Layer<
  LeanLanguageServices,
  never,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem
> = Layer.effect(LeanLanguageServices)(make());
