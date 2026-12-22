// Third-party imports
import { Effect, Layer } from 'effect';
import { CliOutput } from 'effect/cli';

// Local imports - CLI
import {
  writeTextStderr,
  writeTextStdout,
} from '@cli/runtime/platform/logSinks';

/**
 * Where effect/cli's own help, usage-error and version text goes: help and
 * the version to stdout, a usage error (its message and the command's usage
 * line) to stderr, so stdout stays clean under `--output-format json|ndjson`.
 */
export const cliPresenterLayer = (colors: boolean) => {
  const formatter = CliOutput.defaultFormatter({ colors });
  return Layer.succeed(CliOutput.Presenter)({
    present: (event) =>
      Effect.sync(() => {
        switch (event._tag) {
          case 'Help':
            writeTextStdout(formatter.formatHelpDoc(event.helpDoc));
            return;
          case 'InvalidInvocation':
            writeTextStderr(
              [
                ...event.errors.map(formatter.formatCliError),
                `Usage: ${event.helpDoc.usage}`,
                'Add --help to see its commands and flags.',
                // A question typed as a command: `texra -p "what is ..."`.
                ...(event.errors.some(
                  (error) =>
                    error._tag === 'UnknownSubcommand' &&
                    error.parent?.length === 1,
                )
                  ? [
                      'To ask the assistant, use `texra run --instruction "..."`.',
                    ]
                  : []),
              ].join('\n'),
            );
            return;
          case 'Version':
            writeTextStdout(formatter.formatVersion(event.name, event.version));
        }
      }),
  });
};
