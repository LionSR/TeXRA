import { Effect } from 'effect';

import { DatabaseOpenFailed } from '@texra-ai/worldline';

import { runCli } from '../commands/root';
import { CliUsageError } from '../runtime/platform/cliContext';
import { formatCrashReportLine } from '../runtime/platform/cliManifest';
import { runCliEntry } from '../runtime/platform/logSinks';

// The process entry: one run. Each command disposes the runtime it built
// (`cliCommand`), so nothing is left here to shut down. Usage and database
// errors already tell the user what to do. Only unexpected errors warrant
// a report to the issue tracker.
await Effect.runPromise(
  runCliEntry(
    'TeXRA CLI',
    async () => (await runCli()).exitCode,
    (error) =>
      error instanceof CliUsageError || error instanceof DatabaseOpenFailed
        ? undefined
        : formatCrashReportLine(),
  ),
);
