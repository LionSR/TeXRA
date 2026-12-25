// Third-party imports
import {
  Context,
  Effect,
  Exit,
  FileSystem,
  Path,
  PubSub,
  Result,
  Scope,
  Semaphore,
  Stream,
} from 'effect';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';

// Local imports - session and host capabilities
import { Sessions, type Session } from '@texra-ai/worldline';
import { ToolAvailability } from '@texra-ai/worldline/host';
import {
  AppState,
  GlobalValues,
  ToolCatalog,
  ToolRegistry,
} from '@texra-ai/worldline/plugins';
import { Rejected } from '@texra-ai/worldline/schemas';
import { linkedClient } from '@texra/controllers/server/client';
import { HostWindows } from '@texra/controllers/server/hostWindows';
import {
  attachWindowHost,
  type WindowHost,
} from '@texra/controllers/server/windowHost';
import {
  openGlobalConfig,
  openProjectRoots,
  openProjectSession,
} from '@texra/controllers/session/openProjectSession';
import type { TexraProcessServices } from '@texra/controllers/texraProcessLayer';
import {
  coordinateProjects,
  followTaskReports,
} from '@texra/controllers/session/coordinateProjects';
import type { CliContext } from '@cli/runtime/platform/cliContext';
import type { CliPlatformServices } from '@cli/runtime/platform/initPlatform';
import { reviewBot } from './tui/hosts/tuiUiHost';
import { followProjectRequests } from './tui/state/approvalQueue';
import { followTuiPreviews } from './tui/state/subscribeApprovals';
import { appendLocalNotice } from './tui/state/transcript';

/** The terminal stays in --cwd. Attaching another project gives this
 * chat access to its session until close or exit. Recent service tasks
 * are only suggestions for open, never permission to read a project. */
export const cliBot = Effect.fn('cliBot')(function* (
  { cwd, storageRoot }: CliContext,
  { service }: CliPlatformServices,
  source: Session,
) {
  const scope = yield* Effect.scope;
  const link = Result.getOrUndefined(service);
  const windows = yield* HostWindows;
  const services = Context.pick(
    FileSystem.FileSystem,
    Path.Path,
    ChildProcessSpawner,
    AppState,
    GlobalValues,
    ToolCatalog,
    ToolRegistry,
    ToolAvailability,
    Sessions,
    HostWindows,
  )(yield* Effect.context<TexraProcessServices>());
  const projects = new Map<
    string,
    { session: Session; scope: Scope.Closeable }
  >();
  const changes = yield* Semaphore.make(1);
  const sessions = () => [
    source,
    ...[...projects.values()].map(({ session }) => session),
  ];
  const opened = yield* PubSub.sliding<void>({ capacity: 1, replay: 1 });
  yield* Effect.forkScoped(
    followTaskReports(source, { sessions, opened: Stream.fromPubSub(opened) }),
  );
  const warn = (message: string) =>
    Effect.sync(() => appendLocalNotice(message));
  const global = yield* Effect.cached(
    openGlobalConfig(storageRoot, warn).pipe(Scope.provide(scope)),
  );
  const recent = link
    ? linkedClient(link).pipe(
        Effect.flatMap((client) => client['tasks.list']({})),
        Effect.map((tasks) => [
          ...new Set(tasks.map((task) => task.workspace)),
        ]),
      )
    : Effect.succeed([]);
  const coordinate: WindowHost['coordinate'] = (request) =>
    coordinateProjects(
      source,
      {
        sessions,
        active: () => cwd,
        recent,
        remembered: Effect.succeed([]),
        slack: () =>
          Effect.fail(
            new Rejected({ reason: 'Slack is available in TeXRA Desktop.' }),
          ),
        open: (root) =>
          changes.withPermit(
            Effect.gen(function* () {
              if (projects.has(root)) return;
              const child = yield* Scope.fork(scope);
              const session = yield* Effect.gen(function* () {
                const roots = yield* openProjectRoots(
                  storageRoot,
                  root,
                  yield* global,
                  warn,
                );
                const { session } = yield* openProjectSession(roots, service);
                yield* Effect.forkScoped(followTuiPreviews(session));
                yield* Effect.forkScoped(followProjectRequests(session));
                return session;
              }).pipe(
                Scope.provide(child),
                Effect.onError(() => Scope.close(child, Exit.void)),
              );
              projects.set(root, { session, scope: child });
              yield* PubSub.publish(opened, undefined);
            }),
          ),
        close: (root, session, stillSafe) =>
          changes.withPermit(
            Effect.gen(function* () {
              // It holds only while `session` is the project opened at
              // `root`; the guard keeps another session's scope open.
              yield* stillSafe;
              const opened = projects.get(root);
              if (opened?.session !== session) return;
              projects.delete(root);
              yield* Scope.close(opened.scope, Exit.void);
            }),
          ),
      },
      (review) =>
        review.kind === 'show'
          ? Effect.fail(
              new Rejected({
                reason:
                  'A terminal stays in its current project. Use open to add a project.',
              }),
            )
          : reviewBot(review),
      request,
    ).pipe(Effect.provideContext(services));
  const attach: Session['attach'] = ({ emit }) =>
    link
      ? attachWindowHost(link, cwd, { emit, coordinate })
      : windows.attachLocal(source, { emit, coordinate });
  return attach;
});
