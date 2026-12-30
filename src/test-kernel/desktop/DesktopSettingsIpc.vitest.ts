import { layer } from '@effect/vitest';
import { Effect, FiberSet, FileSystem, Option, Stream } from 'effect';
import { expect, vi } from 'vitest';
import { APPROVAL_POLICY_SETTING } from '@texra-ai/worldline/schemas';
import type { DesktopSettingsIpcOptions } from '@desktop/main/desktopSettingsIpc';
import { fakeConfig } from '@test/support/FakePlatform';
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
 * The settings IPC over a session whose roots carry `config`, and a client
 * of it, for the test's scope: one root holds one session, and the IPC
 * subscribes to the process app-signal bus, so both end with the test.
 */
const createSettingsFixture = (config: ConfigProvider) =>
  Effect.gen(function* () {
    // The project's settings reach the body through its session's roots, as
    // the desktop passes them.
    const host = yield* FakeHost;
    const session = yield* TestSession.open({
      ...host.roots,
      storage: host.path('workspace/settings-ipc/storage'),
      config,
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
    const { client, receive } = yield* callOverMessages(
      SettingsRpcs,
      (message) => ipc.receive('view', message),
    );
    const ipc = yield* createDesktopSettingsIpc({
      fork: yield* scopedFork<ProcessServices>().pipe(
        Effect.provide(yield* runtime.contextEffect),
      ),
      send: ({ message }) => {
        // A window's channel answers on a later turn.
        setImmediate(() => spawn(receive(message)));
      },
      bindings: createStubSettingsBindings(),
      signInPresenter: () => ({
        presentSignInUrl: () => Effect.void,
        presentDeviceCode: () => Effect.void,
      }),
      roots: session.roots,
    });
    return client;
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

    // One desktop process holds several projects, so its own environment never
    // had the key, and settings called a provider unset that runs could use.
    it.effect("shows a key the project's .env sets", () =>
      Effect.gen(function* () {
        const { roots } = yield* FakeHost;
        const fs = yield* FileSystem.FileSystem;
        const project = `${roots.workspace}`;
        yield* fs.makeDirectory(project, { recursive: true });
        yield* fs.writeFileString(
          `${project}/.env`,
          'ANTHROPIC_API_KEY=sk-ant-from-the-project\n',
        );
        const settings = yield* createSettingsFixture(fakeConfig());
        const shown = yield* settings.state().pipe(
          Stream.filter(({ profile }) => profile !== undefined),
          Stream.runHead,
        );
        const { profile } = Option.getOrThrow(shown);
        expect(
          profile?.find(({ provider }) => provider === 'anthropic')?.status,
        ).toBe('env');
      }),
    );
  },
);
