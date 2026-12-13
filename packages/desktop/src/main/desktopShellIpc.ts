import { Effect } from 'effect';

import {
  DESKTOP_MAIN_COMMANDS,
  isDesktopMainCommand,
  type DesktopCommandId,
  type DesktopMainCommandId,
} from '../shared/desktopCommandSurface.js';
import { DESKTOP_SHELL_COMMANDS } from '../shared/desktopShellMessages.js';
import type { DesktopCommandRoutes } from './desktopIpcTypes.js';
import type { DesktopPush } from '../shared/desktopOutboundMessages.js';

/**
 * The window's desktop commands as the main process sees them: the three it
 * runs itself (`programs`), routed from the renderer by id, and `run`, which
 * the native menu calls for any command and which hands every other one to
 * the renderer. `start` runs a program on a fiber of the window's scope and
 * reports what it fails with.
 */
export function createDesktopShellCommands<E, R>(
  post: (message: DesktopPush) => void,
  programs: Record<DesktopMainCommandId, () => Effect.Effect<void, E, R>>,
  start: (program: Effect.Effect<void, E, R>) => void,
): {
  run(id: DesktopCommandId): void;
  routes: DesktopCommandRoutes;
} {
  const runHere = (id: DesktopMainCommandId): void => start(programs[id]());
  return {
    run: (id) => {
      if (isDesktopMainCommand(id)) runHere(id);
      else post({ command: DESKTOP_SHELL_COMMANDS.RUN_COMMAND, id });
    },
    routes: Object.fromEntries(
      DESKTOP_MAIN_COMMANDS.map((id) => [
        id,
        () => Effect.sync(() => runHere(id)),
      ]),
    ),
  };
}
