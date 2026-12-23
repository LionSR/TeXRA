/**
 * The test kernel's host, process and session as Effect layers, for a
 * suite that builds them per `describe` with `@effect/vitest`'s `layer(L)`
 * and `it.layer(L)`: a block states what it runs over, the block's scope
 * releases it, and nothing is installed at import or held in a slot.
 *
 * `FakeHost.layer` serves a fake host for the block (`buildPerTest: true`
 * gives each test its own); `SessionGraph.layer` is the process a host
 * composes (`processLayer` over the host's app and ports), built over the
 * block's host, with no `ManagedRuntime` (`SessionGraph.hosted` brings a
 * default host); and `TestSession.layer` opens an ephemeral session on it.
 * No host exists by default: a block names the host it runs over.
 */

// Node imports
import { rm } from 'node:fs/promises';

// Third-party imports
import {
  Context,
  Effect,
  FileSystem,
  Layer,
  ManagedRuntime,
  Option,
  Path,
  Ref,
  type Scope,
} from 'effect';
import { HttpClient } from 'effect/http';
import { ChildProcessSpawner } from 'effect/process/ChildProcessSpawner';
import { SubscriptionAccounts } from '@texra-ai/llm/node';

// Local imports
import {
  Sessions,
  type LocalSession,
  type OpenOptions,
  type HostInteractions,
} from '@texra-ai/worldline';
import {
  processLayer,
  ToolAvailability,
  UsageLog,
  type ProcessRuntime,
  type ProcessServices,
} from '@texra-ai/worldline/host';
import { AppNamespace, nodePlatformServices } from '@texra-ai/worldline/node';
import {
  AppSignals,
  Secrets,
  AppState,
  GlobalValues,
  ToolCatalog,
} from '@texra-ai/worldline/plugins';
import { Interactions } from '@agent/runtime/HostInteractions';
import type { SessionServices } from '@agent/runtime/rootLaunch';
import { PlanQuotas } from '@model/planQuotas';
import { globalAppStateLayer } from '@controllers/session/appStateStore';
import { globalDatabaseLayer } from '@controllers/session/globalDatabaseLayer';
import { listSessions, SessionMap } from '@controllers/session/sessionLayer';
import { nodeStore } from '@platform/defaults/nodeStore';
import { withForkFailureReporting } from '@platform/processRuntime';
import type { CredentialStore } from '@texra-ai/llm';
import type { WorkspaceRoots } from '@platform/workspaceRoots';
import { SessionRoots } from '@platform/workspaceRoots';
import {
  GlobalDatabase,
  ProjectDatabases,
  type SessionOpenError,
} from '@shared/session/database';
import type { Plugin } from '@tools/plugins';
import { ToolRegistry } from '@tools/toolTable';

import { createFakeHost, type HostRecord } from './fakeHost';
import type { FakeHostOverrides, FakePlatformOptions } from './FakePlatform';
import { nodePlatformLayer } from './fsTestUtils';

/** A host computed when the layer builds, so a per-test temp directory
 *  made in `beforeEach` is already there. */
type HostBuilder = () => HostRecord | Promise<HostRecord>;

/**
 * The host a block's process follows: the block's `FakeHost.layer` makes it,
 * and a test's own `FakeHost.layer` inside the block points it at the test's
 * host while that layer lives. A process is built once per block while hosts
 * change per test, so its ports read this on every call.
 */
class CurrentHost extends Context.Service<CurrentHost, Ref.Ref<HostRecord>>()(
  '@test/support/CurrentHost',
) {}

/**
 * The fake host a block or a test runs over, for the layer's lifetime; the
 * release removes its root. Inside a block that already has one, it also points the block's process
 * at this host until its release, which points it back.
 */
export class FakeHost extends Context.Service<FakeHost, HostRecord>()(
  '@test/support/FakeHost',
) {
  /** A host from `options` and `overrides`, or from a builder when it must
   *  be computed at build time. */
  static layer(
    optionsOrBuilder: FakePlatformOptions | HostBuilder = {},
    overrides: FakeHostOverrides = {},
  ): Layer.Layer<FakeHost | CurrentHost> {
    const build: HostBuilder =
      typeof optionsOrBuilder === 'function'
        ? optionsOrBuilder
        : () => createFakeHost(optionsOrBuilder, overrides);
    return Layer.effectContext(
      Effect.gen(function* () {
        const host = yield* Effect.acquireRelease(
          Effect.promise(async () => build()),
          ({ root }) =>
            Effect.promise(() => rm(root, { recursive: true, force: true })),
        );
        const outer = yield* Effect.serviceOption(CurrentHost);
        const current = Option.isSome(outer)
          ? outer.value
          : yield* Ref.make(host);
        if (Option.isSome(outer))
          yield* Effect.acquireRelease(Ref.getAndSet(current, host), (was) =>
            Ref.set(current, was),
          );
        return Context.make(FakeHost, host).pipe(
          Context.add(CurrentHost, current),
        );
      }),
    );
  }
}

/** The application state under the host's own storage root, for a suite that
 *  runs no process: the store its process would open. */
export const hostAppState: Layer.Layer<AppState, never, FakeHost> =
  Layer.unwrap(
    Effect.map(FakeHost, ({ app, roots: { globalStorage } }) =>
      globalAppStateLayer(globalStorage, app.settings).pipe(
        Layer.provide(globalDatabaseLayer(globalStorage)),
        Layer.provide(nodePlatformLayer),
        Layer.orDie,
      ),
    ),
  );

/** A block process's secrets: each member reads the host the block points
 *  at when it is called. */
const followedSecrets = (current: Ref.Ref<HostRecord>): CredentialStore => {
  const secrets = () => Ref.getUnsafe(current).secrets;
  return {
    get: (key) => secrets().get(key),
    set: (key, value) => secrets().set(key, value),
    delete: (key) => secrets().delete(key),
    listStoredKeys: () => secrets().listStoredKeys(),
  };
};

/**
 * The services a host's `ProcessRuntime` holds, one tag each, for
 * `Context.pick`: the `ProcessServices` type is a union nothing enumerates
 * as values, so they are listed once here. Every process serves the
 * platform services (`PlatformServices`): the Node
 * `FileSystem`, `Path` and `ChildProcessSpawner`, the `GlobalDatabase`
 * handle, the `HttpClient`, `Secrets` with its `SubscriptionAccounts`,
 * `AppState`, `GlobalValues`, `UsageLog` and `AppSignals`. The agent runtime
 * adds (`RunServices`)
 * the plans' `PlanQuotas`, the `ToolRegistry`
 * and `ToolAvailability`; the composition adds its `ToolCatalog`; and a
 * composition root opens its sessions through `Sessions`, with the internal
 * `SessionMap` and the project stores (`ProjectDatabases`) beside it, which
 * `sessionHandleOf` and the store faults ask.
 */
const PROCESS_SERVICES = [
  FileSystem.FileSystem,
  Path.Path,
  ChildProcessSpawner,
  GlobalDatabase,
  ProjectDatabases,
  HttpClient.HttpClient,
  Secrets,
  SubscriptionAccounts,
  AppState,
  GlobalValues,
  UsageLog,
  AppSignals,
  AppNamespace,
  PlanQuotas,
  ToolRegistry,
  ToolAvailability,
  ToolCatalog,
  Sessions,
  SessionMap,
] as const;

/** What the kernel's process serves: a host's, and the internal services
 *  the suites read beside it (`SessionMap` and the project stores), which
 *  `processLayer`'s type omits. */
type KernelProcess = ProcessServices | Sessions | SessionMap | ProjectDatabases;

/**
 * The process over the host's app (its settings and plugins) and `plugins`,
 * its files and child processes served by `platform`, built over the
 * block's host. The platform is Node's unless a block scripts the spawner.
 */
const composedProcess = ({
  plugins: extra = [],
  platform = nodePlatformServices,
}: {
  readonly plugins?: readonly Plugin[];
  readonly platform?: Layer.Layer<
    FileSystem.FileSystem | Path.Path | ChildProcessSpawner
  >;
} = {}) =>
  // `processLayer` serves the internal `SessionMap` beside `Sessions`
  // (provideMerge); `sessionHandleOf` asks it.
  // It serves the project stores and the process identity the same way;
  // the store faults borrow a project's store through them.
  // cast: the process layer provides these, which its type omits.
  Layer.unwrap(
    Effect.gen(function* () {
      const host = yield* FakeHost;
      const secrets = followedSecrets(yield* CurrentHost);
      return processLayer({
        // Under the host's storage root: its global storage, and its
        // mcp.json rather than the developer's `~/.texra/mcp.json`.
        storageRoot: host.roots.storageRoot,
        settings: host.app.settings,
        // An app's plugin is listed without its probe: a real one spawns the
        // CLI it looks for on every session open, so its answer would be the
        // developer's machine's.
        plugins: [
          ...host.app
            .plugins()
            .map(({ availability: _, ...plugin }): Plugin => plugin),
          ...extra,
        ],
        secrets: Secrets.layer(secrets, host.app.client),
        // The process reports no usage; the telemetry suite starts its own.
        usageLog: UsageLog.disabled,
        // The suite's captured entries are the assertion surface: emit every
        // level the programs run and let each test filter what it reads.
        minimumLogLevel: 'Trace',
      }).pipe(Layer.provide(Layer.merge(platform, nodeStore)));
    }),
  ) as Layer.Layer<KernelProcess, never, FakeHost | CurrentHost>;

/**
 * The process a host composes, as a layer over the block's fake host:
 * `processLayer` over the host's app (`HARNESS_APP` unless the host names
 * another) and the fake host's secrets. The process keeps the storage root
 * of the host it was built over, so its application state lasts for the
 * block; its secrets are those of the host the block points at when they are
 * read, so they follow its per-test hosts. Built once per block and released
 * with it, which closes the sessions still open on it.
 */
const graph = composedProcess();

export const SessionGraph = {
  layer: graph,

  /**
   * The same process over a default fake host of the block's own, for a
   * block that names none: its tests run over that host, or over a
   * per-test `FakeHost.layer` that replaces it for the test. A block that
   * names its own host composes `layer` over it instead
   * (`Layer.provideMerge(SessionGraph.layer, FakeHost.layer(options))`).
   */
  hosted: Layer.provideMerge(graph, FakeHost.layer()),

  /**
   * The same process with `plugins` beside the app's, or `platform` in
   * place of the Node filesystem, path and spawner: for a case that composes
   * two processes in turn (a restart with a changed plugin) or starts
   * scripted processes.
   */
  with: composedProcess,

  /**
   * A `ProcessRuntime` over the calling fiber's services, for a subject that
   * takes a host's runtime (the CLI's log sinks and view binding, a desktop
   * window's hosts): what it forks or runs there runs on the block's graph,
   * and disposing it when the scope closes releases none of the graph. Only
   * the process services travel (`PROCESS_SERVICES`), never the fiber's
   * scope or a test's own services: a program run on the runtime would
   * otherwise register its cleanup against the block layer's scope.
   */
  runtime: Effect.acquireRelease(
    Effect.map(Effect.context<KernelProcess>(), (context) =>
      withForkFailureReporting(
        ManagedRuntime.make(
          Layer.succeedContext(Context.pick(...PROCESS_SERVICES)(context)),
        ),
      ),
    ),
    (runtime) => runtime.disposeEffect,
  ) satisfies Effect.Effect<ProcessRuntime, never, KernelProcess | Scope.Scope>,
};

/**
 * A session on the block's graph, open while the layer lives and closed
 * with it: the public `LocalSession` a host holds, over the fake host's
 * roots unless the suite names its own, and ephemeral unless its
 * `options` ask for the root's store. One root holds one session, so a
 * per-test block reopens it for each test once the previous test's has
 * closed.
 */
export class TestSession extends Context.Service<TestSession, LocalSession>()(
  '@test/support/TestSession',
) {
  /** The session for the calling scope, for a test whose roots are only
   *  known in its body; closed when the scope closes. */
  static open(
    roots?: WorkspaceRoots,
    options?: OpenOptions,
  ): Effect.Effect<
    LocalSession,
    SessionOpenError,
    Sessions | FakeHost | Scope.Scope
  > {
    return Effect.acquireRelease(
      Effect.gen(function* () {
        const sessions = yield* Sessions;
        return yield* sessions.open(roots ?? (yield* FakeHost).roots, options);
      }),
      (session) =>
        Effect.flatMap(Sessions, (sessions) => sessions.close(session.roots)),
    );
  }

  static layer(
    roots?: WorkspaceRoots,
    options?: OpenOptions,
  ): Layer.Layer<TestSession, SessionOpenError, Sessions | FakeHost> {
    return Layer.effect(TestSession, TestSession.open(roots, options));
  }
}

/**
 * The internal handle of `session` (its log, requests, interactions and
 * run registry), for a suite that seeds rows or drives the session as the
 * harness does; a host never holds it. The session must be open on this
 * fiber's graph.
 */
export const sessionHandleOf = (
  session: LocalSession,
): Effect.Effect<Context.Context<SessionServices>, never, SessionMap> =>
  Effect.flatMap(listSessions, (open) => {
    const handle = open.find(
      (candidate) =>
        Context.get(candidate, SessionRoots).storage === session.roots.storage,
    );
    return handle === undefined
      ? Effect.die(new Error(`No session is open at ${session.roots.storage}.`))
      : Effect.succeed(handle);
  });

/** The handle of the block's session (`TestSession`). */
export const testSessionHandle = Effect.flatMap(TestSession, sessionHandleOf);

/** The sessions `isolatedTestSession` opened in this worker, across every
 *  file it runs: each names its storage root by its number, so no two of
 *  them share one. */
let isolatedSessions = 0;

/**
 * A session of the calling scope's own, beside the block's: over the
 * fake host's roots with a storage root of its own (one root
 * holds one session, so a test opens as many as it needs), with
 * `interactions` attached as its presentation host when given. It is
 * opened as by a host whose person answers from the view (`answeredFromView`), so
 * a request its runs open waits for its decision rather than being denied.
 * Returns the internal handle a suite seeds rows on and hands run-scoped
 * code; the session closes with the scope.
 */
export const isolatedTestSession = (
  interactions?: HostInteractions,
): Effect.Effect<
  Context.Context<SessionServices>,
  SessionOpenError,
  Sessions | SessionMap | FakeHost | Scope.Scope
> =>
  Effect.gen(function* () {
    isolatedSessions += 1;
    const { roots } = yield* FakeHost;
    const session = yield* TestSession.open(
      { ...roots, storage: `${roots.storage}/isolated/${isolatedSessions}` },
      { answeredFromView: true },
    );
    const handle = yield* sessionHandleOf(session);
    if (interactions !== undefined)
      yield* Context.get(handle, Interactions).attach(interactions);
    return handle;
  });
