// The headless program of the TeXRA background service: `texra service run`
// alone, with none of the chat TUI. The VS Code extension and the desktop app ship
// this bundle and start it with their own runtime as Node
// (`ELECTRON_RUN_AS_NODE=1`); the CLI starts its full program with the
// same command.
import { Effect } from 'effect';
import { Command } from 'effect/cli';

import {
  CLI_GLOBAL_FLAGS,
  runCliCommandLine,
} from '../commands/_helpers/cliCommand';
import { serviceCommand } from '../commands/service';
import { readCliArgv } from '../runtime/platform/cliContext';
import { runCliEntry } from '../runtime/platform/logSinks';

export const run = () =>
  Effect.runPromise(
    runCliEntry(
      'TeXRA service',
      async () =>
        (
          await runCliCommandLine(
            // Hosts start this bundle as they start the full CLI, with
            // `service run`, so it parses that one subcommand of `texra`.
            Command.make('texra').pipe(
              Command.withSubcommands([serviceCommand]),
              Command.withGlobalFlags(CLI_GLOBAL_FLAGS),
            ),
            readCliArgv(),
          )
        ).exitCode,
    ),
  );
