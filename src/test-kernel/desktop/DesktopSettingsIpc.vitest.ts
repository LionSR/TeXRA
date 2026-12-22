import { layer } from '@effect/vitest';
import { Effect, FiberSet } from 'effect';
import { RpcClient } from 'effect/rpc';
import { expect, vi } from 'vitest';
import { APPROVAL_POLICY_SETTING } from '@texra-ai/worldline/schemas';
import type { DesktopSettingsIpcOptions } from '@desktop/main/desktopSettingsIpc';
import { fakeConfig, FakeStateStore } from '@test/support/FakePlatform';
import { FakeHost, SessionGraph, TestSession } from '@test/support/testKernel';
import { callOverMessages } from '@texra/shared/rpcOverMessages';
import { SettingsRpcs } from '@texra/shared/settingsView/settingsViewMessages';
import type { ConfigProvider } from '@texra-ai/worldline/plugins';
import { scopedFork, type ProcessServices } from '@texra-ai/worldline/host';

const noOpEffect = (): Effect.Effect<void> => Effect.void;

/** Inert settings bindings; a test overrides the members it observes. */
function createStubSettingsBindings(): DesktopSettingsIpcOptions['bindings'] {
  return {
    dialogs: {
      notify: noOpEffect,
      input: () => Effect.undefined,
      confirm: () => Effect.succeed(true),
    },
    externalOpener: { openExternal: noOpEffect },
    openPath: noOpEffect,
    openDirectory: noOpEffect,
    runInTerminal: noOpEffect,
  };
}

/**
 * The settings IPC over a session whose roots carry `config` and stores of
 * their own, and a client of it, for the test's scope: one root holds one session, and the IPC
 * subscribes to the process app-signal bus, so both end with the test.
 */
const createSettingsFixture = (config: ConfigProvider) =>
  Effect.gen(function* () {
    // The paper's three setting slots reach the body through its session's
    // roots, as the desktop passes them.
    const host = yield* FakeHost;
    const session = yield* TestSession.open({
      ...host.roots,
      storage: host.path('workspace/settings-ipc/storage'),
      config,
      workspaceState: new FakeStateStore(),
      repoState: new FakeStateStore(),
      globalState: new FakeStateStore(),
    });
    const runtime = yield* SessionGraph.runtime;
    // What the IPC spawns runs in the case's scope, which interrupts it on
    // close, instead of on the runtime where nothing joins it.
    const spawn = yield* FiberSet.makeRuntime<ProcessServices>().pipe(
      Effect.provide(yield* runtime.contextEffect),
    );
    const { createDesktopSettingsIpc } = yield* Effect.promise(
      () => import('@desktop/main/desktopSettingsIpc'),
    );
    const { protocol, receive } = yield* callOverMessages((message) =>
      ipc.receive('view', message),
    );
    const ipc = yield* createDesktopSettingsIpc({
      spawn: (program) => {
        spawn(program);
      },
      fork: yield* scopedFork<ProcessServices>().pipe(
        Effect.provide(yield* runtime.contextEffect),
      ),
      send: ({ message }) => {
        // A window's channel answers on a later turn.
        setImmediate(() => spawn(receive(message)));
      },
      bindings: createStubSettingsBindings(),
      signInPresentation: {
        openSubscriptionSignInUrl: () => Effect.void,
        presentSubscriptionSignInUrl: () => Effect.void,
        presentSubscriptionDeviceCode: () => Effect.void,
      },
      roots: session.roots,
    });
    return yield* RpcClient.make(SettingsRpcs).pipe(
      Effect.provideService(RpcClient.Protocol, protocol),
    );
  });

// Live clock: the IPC's programs finish on real event-loop turns.
layer(SessionGraph.hosted, { excludeTestServices: true })(
  'desktop settings IPC',
  (it) => {
    it.effect(
      'writes the approval policy to the local config scope, not global or the project file',
      () =>
        Effect.gen(function* () {
          const config = fakeConfig();
          const update = vi.spyOn(config, 'update');

          const settings = yield* createSettingsFixture(config);

          yield* settings.updateStateSetting({
            key: APPROVAL_POLICY_SETTING.key,
            value: 'yolo',
          });
          expect(config.get(APPROVAL_POLICY_SETTING.key)).toBe('yolo');
          // Security-adjacent scope pin: a per-workspace approval bypass must
          // never be written to the global config target (see issue #7085),
          // nor to the project file a cloned repository controls.
          expect(update).toHaveBeenCalledWith(
            APPROVAL_POLICY_SETTING.key,
            'yolo',
            'local',
          );
        }),
    );
  },
);
