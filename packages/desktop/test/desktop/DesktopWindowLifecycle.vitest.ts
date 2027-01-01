import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';

import { installDesktopBeforeQuitWiring } from '@desktop/main/desktopWindowLifecycle';

describe('desktop window lifecycle', () => {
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
