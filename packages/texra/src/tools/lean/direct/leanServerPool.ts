/**
 * The {@link LeanLanguageServices} over `lake env lean --server`, in every
 * host: every operation as an Effect over an `RcMap` of the roots in use,
 * keyed by workspace root.
 *
 * The map counts who holds a root: a call holds it for its duration, and
 * once more in the scope the caller provides (its run's), so a root lives
 * while a run that used it lives or a call uses it, and its server stops
 * when the last of them ends. Which server serves the root is the root's
 * own, decided under its lock: the first call starts one, and a call that
 * finds it ended (a crash, a failed start, `stop_server`) starts another,
 * once for every call that found it so. `restart_server` replaces every
 * root's (each on its own, so one failure does not interrupt a sibling); a
 * spawn that hits a full file table stops the other roots' servers and
 * retries once. Closing the layer's scope ends the map and its servers.
 * Nothing is spawned until a Lean tool is invoked.
 */

import * as path from 'node:path';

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
import { withLogChannel } from '@texra-ai/worldline/plugins';
import { pathExists } from '@texra-ai/worldline/node';
import {
  causeChain,
  formatResultCount,
  toErrorMessage,
} from '@texra-ai/worldline/schemas';

import { runLakeCommand } from './lakeCommands';
import {
  makeLeanServer,
  type LeanRequestError,
  type LeanServer,
} from './leanServer';
import { LeanLanguageServices } from '../leanLanguageServices';
import {
  LEAN_INSPECTIONS,
  LeanFailed,
  type LeanInspection,
  type LeanInspectionReply,
  type LeanProjectCommand,
} from '../leanTypes';
import type { LeanServerInfo } from '../leanServerInfo';

const LOG_CHANNEL = 'lean.direct';

/**
 * Lake arguments for project commands that fan out across all active servers.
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
}

const make = Effect.fn('LeanServerPool.make')(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // No idle time-to-live: a root is let go as soon as its last holder ends.
  const slots = yield* RcMap.make({
    lookup: (_root: string): Effect.Effect<Slot, never, Scope.Scope> =>
      Effect.all({
        lock: Semaphore.make(1),
        current: ScopedRef.make<Current>(() => STARTING),
      }),
  });

  /** Every root the map holds now, read without taking a reference. */
  const heldSlots = Effect.suspend(() => {
    const { state } = slots;
    if (state._tag === 'Closed') return Effect.succeed([]);
    return Effect.forEach([...state.map], ([root, entry]) =>
      Effect.map(Deferred.await(entry.deferred), (slot) => ({ root, slot })),
    );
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
   * The root's slot, held in the caller's scope and in `owner`: a root lives
   * while a run that used it lives or a call uses it. Both references are
   * to one slot, since the first keeps it in the map.
   */
  const hold = Effect.fn('LeanServerPool.hold')(function* (
    root: string,
    owner: Scope.Scope,
  ) {
    const slot = yield* RcMap.get(slots, root).pipe(Scope.provide(owner));
    yield* RcMap.get(slots, root);
    return slot;
  });

  /**
   * The root's running server, its slot held as `hold` holds it. A spawn
   * that finds the file table full stops the other roots' servers, whose
   * descriptors that frees, and retries once. Every call that starts a
   * server comes through here, so a failed start carries the setup advice
   * whatever the command.
   */
  const lease = Effect.fn('LeanServerPool.lease')(function* (
    root: string,
    owner: Scope.Scope,
    restart = false,
  ) {
    const slot = yield* hold(root, owner);
    return yield* serve(root, slot, restart).pipe(
      Effect.catchIf(
        (error) => isFileTableExhausted(error),
        Effect.fnUntraced(function* (error: LeanFailed) {
          const others = (yield* heldSlots).filter(
            (held) =>
              held.root !== root &&
              ScopedRef.getUnsafe(held.slot.current).status === 'started',
          );
          if (others.length === 0) return yield* error;
          yield* Effect.logWarning(
            `Lean spawn hit a full file table; stopping other servers and retrying (${toErrorMessage(error)})`,
          ).pipe(withLogChannel(LOG_CHANNEL));
          yield* Effect.forEach(others, (held) => stop(held.slot), {
            concurrency: 'unbounded',
            discard: true,
          });
          return yield* serve(root, slot, false);
        }),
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
   * held for the call and in the caller's scope. The server ending under
   * the call (a stop or a crash) is worded here as `LeanFailed`.
   */
  const withServer = <A>(
    filePath: string,
    use: (
      server: LeanServer,
      absolute: string,
    ) => Effect.Effect<A, LeanRequestError>,
  ) =>
    Effect.gen(function* () {
      const owner = yield* Scope.Scope;
      const { root, absolute } = yield* requireRoot(filePath);
      return yield* Effect.scoped(
        Effect.flatMap(lease(root, owner), (server) => use(server, absolute)),
      );
    }).pipe(
      Effect.mapError((error) => {
        switch (error._tag) {
          case 'LeanFailed':
            return error;
          // The server's answer, not its end.
          case 'JsonRpcRequestError':
            return new LeanFailed({ message: error.message, cause: error });
          case 'LeanSessionNotRunning':
          case 'JsonRpcConnectionDisposed':
            return new LeanFailed({
              message: `The Lean server stopped: ${error.message}`,
              cause: error,
            });
        }
      }),
    );

  const runLake = Effect.fn('LeanServerPool.runLake')(function* (
    roots: ReadonlyArray<string>,
    owner: Scope.Scope,
    args: readonly string[],
  ) {
    if (roots.length === 0) {
      return yield* new LeanFailed({
        message: `No Lean project session active. Run a Lean tool against a file in your project first, then retry "${args.join(' ')}".`,
      });
    }
    // Held for the command's duration: a build is the root's activity. It
    // needs no server, so it starts none.
    const results = yield* Effect.forEach(
      roots,
      (root) =>
        Effect.scoped(
          hold(root, owner).pipe(
            Effect.andThen(
              runLakeCommand(root, args).pipe(
                Effect.provideService(
                  ChildProcessSpawner.ChildProcessSpawner,
                  spawner,
                ),
              ),
            ),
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
  )(function* (command: LeanProjectCommand) {
    const owner = yield* Scope.Scope;
    // Project commands aren't tied to a file: they apply to every root a run
    // or a call holds.
    const held = yield* heldSlots;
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
          held.map(({ root }) => Effect.scoped(lease(root, owner, true))),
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
          owner,
          LAKE_PROJECT_ARGS[command],
        );
        return;
    }
  });

  const fetchDiagnosticsForFile = (file: string) =>
    withServer(file, (server, absolute) => server.diagnostics(absolute)).pipe(
      Effect.withSpan('LeanServerPool.fetchDiagnosticsForFile'),
    );

  // Drop the cached open state and re-open with fresh contents.
  const restartFile = (filePath: string) =>
    withServer(filePath, (server, absolute) =>
      server.restartFile(absolute),
    ).pipe(Effect.withSpan('LeanServerPool.restartFile'));

  const inspect = <K extends LeanInspection>(
    kind: K,
    filePath: string,
    line: number,
    column: number,
  ) => {
    const { method, reply } = LEAN_INSPECTIONS[kind];
    return withServer(filePath, (server, absolute) =>
      server.requestElaborated(absolute, line, column, method),
    ).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.NullOr(reply))),
      Effect.map((data): Result.Result<LeanInspectionReply<K>, string> =>
        data
          ? Result.succeed(data)
          : Result.fail('Lean returned no data for this position.'),
      ),
      Effect.catch((error) =>
        Effect.succeed<Result.Result<LeanInspectionReply<K>, string>>(
          Result.fail(toErrorMessage(error)),
        ),
      ),
      Effect.withSpan('LeanServerPool.inspect', {
        attributes: { method },
      }),
    );
  };

  const listServers = Effect.flatMap(heldSlots, (held) =>
    Effect.forEach(held, ({ root, slot }): Effect.Effect<LeanServerInfo> => {
      const current = ScopedRef.getUnsafe(slot.current);
      return current.status === 'started'
        ? current.server.info
        : Effect.succeed({ workspaceRoot: root, ...current });
    }),
  );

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
