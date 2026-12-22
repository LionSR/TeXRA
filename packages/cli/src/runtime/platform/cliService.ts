/**
 * The CLI's binding of the service link (`linkService`,
 * `@texra/controllers/server/client`): the service is started from this
 * build's own entry, and what the link waits on is said on stderr.
 * `texra service run` itself is `serve` (`@texra/controllers/server/serve`).
 */
import { Effect } from 'effect';

import { SERVICE_COMMAND } from '@texra/controllers/server/discovery';
import { linkService, spawnService } from '@texra/controllers/server/client';

import { readCliEntrypointPath } from './cliContext';
import { writeTextStderr } from './logSinks';

/**
 * The storage root's service for the caller's scope, started from this
 * build's entry when none answers if `startsService` (a command that runs
 * or lists tasks).
 */
export const linkCliService = (storageRoot: string, startsService: boolean) =>
  linkService(
    spawnService(storageRoot, process.execPath, [
      ...process.execArgv,
      readCliEntrypointPath(),
      ...SERVICE_COMMAND,
    ]),
    {
      startsService,
      // The wait lasts as long as the older build's tasks, so the command
      // says what it waits for and how to stop waiting.
      waiting: (waitingFor) =>
        Effect.sync(() =>
          writeTextStderr(
            `${waitingFor} To stop waiting, run \`texra service stop\`: its running tasks stop and can be resumed.`,
          ),
        ),
    },
  );
