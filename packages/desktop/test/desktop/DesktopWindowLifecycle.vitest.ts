import { Effect } from 'effect';
import { describe, expect, it, vi } from 'vitest';

import { installDesktopBeforeQuitWiring } from '@desktop/main/desktopWindowLifecycle';

describe('desktop window lifecycle', () => {
  it('continues a closed-window quit through one shutdown sequence', async () => {
    let listener: ((event: { preventDefault(): void }) => void) | undefined;
    const app = {
      on: vi.fn((_event, handler) => {
        listener = handler;
      }),
      quit: vi.fn(),
    };
    const close = vi.fn();
    let window: { close(): void; isDestroyed(): boolean } | null = {
      close,
      isDestroyed: () => false,
    };
    const shutdownRan = Promise.withResolvers<void>();
    const ranShutdown = vi.fn(() => {
      shutdownRan.resolve();
    });
    const shutdown = Effect.sync(ranShutdown);
    let continueQuit: (() => void) | undefined;
    installDesktopBeforeQuitWiring({
      app,
      getMainWindow: () => window,
      shutdown,
      continueAfterWindowClose: (continuation) => {
        continueQuit = continuation;
      },
    });
    const first = { preventDefault: vi.fn() };
    listener?.(first);
    expect(first.preventDefault).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(ranShutdown).not.toHaveBeenCalled();

    window = null;
    continueQuit?.();
    const second = { preventDefault: vi.fn() };
    listener?.(second);
    await shutdownRan.promise;
    expect(second.preventDefault).toHaveBeenCalledOnce();
    expect(app.quit).toHaveBeenCalledTimes(2);

    listener?.({ preventDefault: vi.fn() });
    expect(ranShutdown).toHaveBeenCalledOnce();
    expect(app.quit).toHaveBeenCalledTimes(2);
  });

  it.each([
    { veto: true, final: 'quit' },
    { veto: false, final: 'install' },
  ])(
    'restarts only after shutdown and with no editor veto (veto=$veto)',
    async ({ veto, final }) => {
      const finished = Promise.withResolvers<void>();
      const events: string[] = [];
      let beforeQuit: ((e: { preventDefault(): void }) => void) | undefined;
      let resume: (() => void) | undefined;
      let open = true;
      const app = {
        on(_event: 'before-quit', listener: typeof beforeQuit) {
          beforeQuit = listener;
        },
        quit() {
          let prevented = false;
          beforeQuit?.({
            preventDefault() {
              prevented = true;
            },
          });
          if (!prevented) events.push('quit');
        },
      };
      const quit = installDesktopBeforeQuitWiring({
        app,
        getMainWindow: () =>
          open
            ? {
                isDestroyed: () => false,
                close() {
                  events.push('close');
                  if (veto) quit.cancelRestart();
                },
              }
            : null,
        shutdown: Effect.sync(() => {
          events.push('shutdown');
          finished.resolve();
        }),
        continueAfterWindowClose: (then) => {
          resume = then;
        },
      });
      quit.restart(() => events.push('install'));
      expect(events).toEqual(['close']);
      open = false;
      // A later normal quit must not inherit a cancelled restart.
      if (veto) app.quit();
      else resume?.();
      await finished.promise;
      expect(events).toEqual(['close', 'shutdown', final]);
    },
  );
});
