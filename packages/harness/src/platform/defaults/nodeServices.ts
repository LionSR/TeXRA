/**
 * The Node services every process serves once: the filesystem, path,
 * child-process spawner and the SQLite files its stores are kept in; and, last
 * in this file, the environment a project's work reads
 * (`workspaceEnvironmentLayer`). A composition root provides this layer to
 * `processLayer`, which serves it to every root's runtime, so a program that
 * reads a file or starts a child process takes the service from context
 * instead of building a Node layer of its own. Module paths, never the
 * `@effect/platform-node` barrel, so loading this pulls in only these services.
 *
 * The spawner is `@effect/platform-node`'s under a supervisor that adds
 * three things it lacks:
 *
 * - One SIGKILL grace. Upstream sends no SIGKILL unless the command names a
 *   `forceKillAfter`; every command and `handle.kill` that names none gets
 *   {@link FORCE_KILL_AFTER}.
 * - A bounded teardown. Upstream awaits the exit event with no limit, so a
 *   child that sleeps uninterruptibly would hold a stop, a shutdown phase and
 *   the runtime's disposal forever. Each spawn has a child scope, closed on a
 *   detached fiber and awaited under a budget. Only the wait is bounded: a
 *   timeout on the close itself would interrupt upstream's finalizer, and
 *   abandon the child instead of reaping it. Past the budget a child still
 *   running gets one SIGKILL and a warning naming its pid, while the close
 *   keeps running. A close that fails inside the budget fails the caller's
 *   scope; one that fails later is logged. With the default grace a close is
 *   waited for 7 s at most on POSIX and 9 s on Windows, past the 5 s deadline
 *   of a lifecycle phase.
 * - Parent-exit cleanup. Every child still live when the process emits `exit`
 *   gets SIGTERM from a synchronous listener, its process group when it leads
 *   one: nothing started here is meant to outlive the process. On Windows
 *   this ends the child alone. Node emits `exit` for a normal exit only, so a
 *   host that dies from a signal it does not handle leaves its children
 *   running, but for the shells `executeCommand` starts (see execUtils).
 *   Handling signals is each host's own.
 *
 * The layer's release only removes the `exit` listener: this layer is also
 * provided per call and per test runtime, where a release that killed live
 * children would end one as its spawn returned.
 *
 * A piped command's handle carries only its last stage's pid, so only that
 * stage gets the `exit` signal and the SIGKILL past the budget.
 */
import { writeSync } from 'node:fs';
import { parseEnv } from 'node:util';
import * as NodeChildProcessSpawner from '@effect/platform-node/NodeChildProcessSpawner';
import {
  Cause,
  ConfigProvider,
  Context,
  Duration,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Option,
  type Path,
  Predicate,
  Record as EffectRecord,
  Schema,
  Scope,
} from 'effect';
import {
  type ChildProcessHandle,
  ChildProcessSpawner,
  make as makeSpawner,
  makeHandle,
} from 'effect/process/ChildProcessSpawner';
import { withLogChannel } from '@logger/effectLog';
import type { StoreDriver } from '@shared/session/storeDriver';
import { ProjectEnvironment } from '@utils/system/nodeWorkspace';
import { IS_WINDOWS } from '@utils/system/platformPaths';
import { nodeFileServices } from '@utils/files/fsDurability';
import { statIfPresent } from '@utils/files/fsEntryExists';
import { ensureError } from '@utils/errors/errorMessage';
import * as ChildProcess from 'effect/process/ChildProcess';
import type { PlatformError } from 'effect/PlatformError';

import { nodeStore } from './nodeStore';

const CHANNEL = 'ChildProcesses';

/** SIGTERM to SIGKILL, for every child whose command names no grace. */
const FORCE_KILL_AFTER = Duration.seconds(5);

/** Upstream's wait after each signal (`processGroupGraceMillis` in
 *  `@effect/platform-node-shared`'s `NodeChildProcessSpawner`, 1 s at 4.2.2);
 *  recheck it on an Effect bump. */
const UPSTREAM_GRACE_MILLIS = 1_000;
/** Slack over upstream's bounded tail before a teardown counts as stuck.
 *  Wider on Windows, where upstream's teardown awaits a `taskkill` spawn
 *  that can take seconds on a loaded machine. */
const TEARDOWN_SLACK_MILLIS = IS_WINDOWS ? 3_000 : 1_000;

const stages = (
  command: ChildProcess.Command,
): ReadonlyArray<ChildProcess.StandardCommand> =>
  command._tag === 'StandardCommand'
    ? [command]
    : [...stages(command.left), ...stages(command.right)];

/** `command` with {@link FORCE_KILL_AFTER} on each stage that names no
 *  grace of its own. */
const withGrace = (command: ChildProcess.Command): ChildProcess.Command => {
  if (command._tag === 'PipedCommand') {
    return ChildProcess.pipeTo(
      withGrace(command.left),
      withGrace(command.right),
      command.options,
    );
  }
  return command.options.forceKillAfter === undefined
    ? ChildProcess.make(command.command, command.args, {
        ...command.options,
        forceKillAfter: FORCE_KILL_AFTER,
      })
    : command;
};

/** The stage whose pid a piped handle carries. */
const lastStage = (
  command: ChildProcess.Command,
): ChildProcess.StandardCommand =>
  command._tag === 'StandardCommand' ? command : lastStage(command.right);

/** Upstream's legitimate teardown, summed over stages: the signal, then
 *  `forceKillAfter` and a SIGKILL grace, plus slack. */
const teardownBudgetMillis = (
  command: ChildProcess.Command,
  killOptions: (
    stage: ChildProcess.StandardCommand,
  ) => ChildProcess.KillOptions,
): number =>
  stages(command).reduce(
    (total, stage) =>
      total +
      Duration.toMillis(killOptions(stage).forceKillAfter ?? Duration.zero) +
      UPSTREAM_GRACE_MILLIS +
      TEARDOWN_SLACK_MILLIS,
    0,
  );

/** Whether signals reach the child's process group: upstream spawns POSIX
 *  children detached (their own group leader) unless told otherwise. */
const leadsGroup = (command: ChildProcess.StandardCommand): boolean =>
  !IS_WINDOWS && command.options.detached !== false;

/** A child process could not be sent `SIGKILL`. */
class ChildNotKilled extends Schema.TaggedError<ChildNotKilled>()(
  'ChildNotKilled',
  { message: Schema.String, cause: Schema.optional(Schema.Defect()) },
) {}

/** Past its budget: one SIGKILL to a child still running, then a warning
 *  naming the pid. The pid is signalled only while Node has not seen its
 *  exit, so a reused pid is not hit here; the exit listener's sweep can race
 *  a reap by milliseconds (see `killLive`). Without a handle (a spawn that failed
 *  or was interrupted after upstream acquired a stage) there is no pid to
 *  signal, only the warning. */
const stopWaiting = Effect.fn('stopWaiting')(function* (
  handle: ChildProcessHandle | undefined,
  command: ChildProcess.Command,
  budgetMs: number,
  via: 'scope close' | 'kill',
) {
  const stage = lastStage(command);
  if (handle === undefined) {
    return yield* Effect.logWarning(
      'Teardown of a failed child process spawn outlived its budget; stopped waiting',
    ).pipe(Effect.annotateLogs({ command: stage.command, budgetMs, via }));
  }
  const running = yield* handle.isRunning.pipe(
    Effect.catch((error: PlatformError) =>
      Effect.logWarning(
        `Could not tell whether child process ${handle.pid} is running: ${error.message}`,
      ).pipe(Effect.as(false)),
    ),
  );
  if (running) {
    yield* Effect.try({
      try: () =>
        process.kill(leadsGroup(stage) ? -handle.pid : handle.pid, 'SIGKILL'),
      catch: (cause) =>
        new ChildNotKilled({ message: ensureError(cause).message, cause }),
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning(
          `Could not SIGKILL child process ${handle.pid}: ${error.message}`,
        ),
      ),
    );
  }
  yield* Effect.logWarning(
    running
      ? 'Child process outlived its teardown budget; sent SIGKILL and stopped waiting'
      : 'Child process teardown outlived its budget; stopped waiting',
  ).pipe(
    Effect.annotateLogs({
      pid: handle.pid,
      command: stage.command,
      budgetMs,
      via,
    }),
  );
}, withLogChannel(CHANNEL));

/** The supervisor over the upstream spawner, built once per layer build. */
const supervisedSpawner = Layer.effect(
  ChildProcessSpawner,
  Effect.gen(function* () {
    const inner = yield* ChildProcessSpawner;
    // Live children and whether each leads its process group; plain state so
    // the synchronous `exit` listener can read it. Unlike stopWaiting, the
    // sweep cannot ask the handle whether Node already reaped a child (that
    // answer is an Effect), so a pid whose exit watcher has not yet run
    // `forget` is signalled even if the OS reused it in that window.
    const live = new Map<number, { readonly group: boolean }>();
    const killLive = () => {
      for (const [pid, { group }] of live) {
        try {
          process.kill(group ? -pid : pid, 'SIGTERM');
        } catch (error) {
          // ESRCH: already gone. Anything else means this child survives the
          // parent, and an exit listener can only write synchronously.
          const code = Predicate.hasProperty(error, 'code')
            ? error.code
            : undefined;
          if (code !== 'ESRCH') {
            writeSync(
              2,
              `Could not stop child process ${pid} at exit: ${typeof code === 'string' ? code : ensureError(error).message}\n`,
            );
          }
        }
      }
    };
    yield* Effect.acquireRelease(
      Effect.sync(() => process.on('exit', killLive)),
      () => Effect.sync(() => process.off('exit', killLive)),
    );

    const spawn = (asked: ChildProcess.Command) =>
      Effect.uninterruptibleMask(
        Effect.fnUntraced(function* (restore) {
          const command = withGrace(asked);
          const child = yield* Scope.make();
          const entry = { group: leadsGroup(lastStage(command)) };
          const forget = (pid: number) => {
            if (live.get(pid) === entry) live.delete(pid);
          };
          // Close the child scope under the budget, on a detached fiber: a
          // close failure inside the budget is the caller's, a late one is
          // logged, and past the budget a running child is SIGKILLed.
          const closeChild = Effect.fn('closeChild')(function* (
            handle: ChildProcessHandle | undefined,
            exit: Exit.Exit<unknown, unknown>,
          ) {
            const budgetMs = teardownBudgetMillis(
              command,
              (stage) => stage.options,
            );
            const closing = yield* Scope.close(child, exit).pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  if (handle !== undefined) forget(handle.pid);
                }),
              ),
              Effect.forkDetach,
            );
            const closed = yield* Fiber.join(closing).pipe(
              Effect.timeoutOption(budgetMs),
            );
            if (Option.isSome(closed)) return;
            yield* stopWaiting(handle, command, budgetMs, 'scope close');
            yield* Fiber.await(closing).pipe(
              Effect.flatMap((late) =>
                Exit.isFailure(late) && !Cause.hasInterruptsOnly(late.cause)
                  ? Effect.logWarning(
                      `Late teardown of child process ${handle?.pid ?? lastStage(command).command} failed: ${Cause.pretty(late.cause)}`,
                    )
                  : Effect.void,
              ),
              withLogChannel(CHANNEL),
              Effect.forkDetach,
            );
          });
          // A failed or interrupted spawn closes its child scope at once, so
          // nothing is left on the caller's scope; a live child's close is
          // registered only once it exists.
          const handle = yield* restore(
            inner.spawn(command).pipe(Scope.provide(child)),
          ).pipe(
            Effect.onError((cause) =>
              closeChild(undefined, Exit.failCause(cause)),
            ),
          );
          yield* Effect.addFinalizer((exit) => closeChild(handle, exit));
          live.set(handle.pid, entry);
          // Leaves the set on exit; a close that interrupts this watcher
          // leaves the entry to the close, so a stuck child stays killable.
          yield* handle.exitCode.pipe(
            Effect.exit,
            Effect.andThen(Effect.sync(() => forget(handle.pid))),
            Effect.forkIn(child),
          );
          return makeHandle({
            ...handle,
            kill: (asked?: ChildProcess.KillOptions) => {
              // A kill that names no grace keeps the command's own, which
              // `withGrace` has set on every stage.
              const options = {
                ...asked,
                forceKillAfter:
                  asked?.forceKillAfter ??
                  lastStage(command).options.forceKillAfter,
              };
              const budgetMs = teardownBudgetMillis(command, () => options);
              return handle.kill(options).pipe(
                Effect.timeoutOrElse({
                  duration: budgetMs,
                  orElse: () => stopWaiting(handle, command, budgetMs, 'kill'),
                }),
              );
            },
          });
        }),
      );

    return makeSpawner(spawn);
  }),
);

/** Node's filesystem, path and child-process services, the spawner
 *  supervised so a child that outlives its teardown budget is killed and
 *  reported. */
export const nodePlatformServices: Layer.Layer<
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner | StoreDriver
> = supervisedSpawner.pipe(
  Layer.provide(NodeChildProcessSpawner.layer),
  Layer.merge(nodeStore),
  Layer.provideMerge(nodeFileServices),
);

/** A project's `.env` exists but could not be read. */
export class ProjectEnvUnreadable extends Schema.TaggedError<ProjectEnvUnreadable>()(
  'ProjectEnvUnreadable',
  {
    file: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `The project's ${this.file} could not be read: ${String(this.cause)}`;
  }
}

/**
 * A project's environment as it stands now: `workspace`'s `.env`, read
 * through the file system the project is on, over a client's provider keys
 * (`clientKeys`), over this process's environment. Served as Effect's
 * `ConfigProvider` (credentials, flags) and as `ProjectEnvironment` (what
 * children start from). The project's file wins, as the more specific
 * scope. No `.env` reads as none.
 */
export const workspaceEnvironment = Effect.fn('workspaceEnvironment')(
  function* (
    workspace: string | undefined,
    clientKeys: Readonly<Record<string, string>> = {},
  ): Effect.fn.Return<
    Context.Context<never>,
    ProjectEnvUnreadable,
    FileSystem.FileSystem
  > {
    const file = `${workspace}/.env`;
    const text = yield* Effect.gen(function* () {
      if (workspace === undefined) return '';
      const fs = yield* FileSystem.FileSystem;
      const found = yield* statIfPresent(fs, file);
      // A directory of that name (a virtualenv made with `python -m venv .env`)
      // holds no variables either.
      if (found === undefined || found.type === 'Directory') return '';
      return yield* fs.readFileString(file);
    }).pipe(
      Effect.mapError((cause) => new ProjectEnvUnreadable({ file, cause })),
    );
    const project: Record<string, string> = {
      ...clientKeys,
      // `FOO=` stays an empty value, which overrides the process's.
      ...EffectRecord.filter(parseEnv(text), Predicate.isNotUndefined),
    };
    return Context.make(
      ConfigProvider.ConfigProvider,
      ConfigProvider.orElse(
        ConfigProvider.fromEnvRecord(project),
        ConfigProvider.fromEnvRecord(process.env),
      ),
    ).pipe(Context.add(ProjectEnvironment, project));
  },
);

/** {@link workspaceEnvironment} read once, as the layer builds. A `.env` that
 *  cannot be read is a defect, so no work starts without the keys it would
 *  lack. */
export const workspaceEnvironmentLayer = (
  workspace: string | undefined,
): Layer.Layer<never, never, FileSystem.FileSystem> =>
  Layer.effectContext(Effect.orDie(workspaceEnvironment(workspace)));
