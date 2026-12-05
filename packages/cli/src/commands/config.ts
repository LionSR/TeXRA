import { Settings } from '@texra-ai/worldline/plugins';
import { Effect } from 'effect';
import { Command } from 'effect/cli';

import { TEXRA_SETTINGS } from '@texra/shared/settings/texraSettings';
import { CliUsageError, type CliContext } from '../runtime/platform/cliContext';
import { cliPlatform } from '../runtime/platform/initPlatform';
import { writeErrorStderr } from '../runtime/platform/logSinks';
import { interactiveTerminalFailure } from '../runtime/terminal/terminalRequirements';

import { cliCommand } from './_helpers/cliCommand';
import { cliResult, emitCliResult } from '../runtime/platform/output';

function formatConfigValue(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value) ?? String(value);
}

const configShow = {
  config: {},
  run: Effect.fn('showConfig')(function* () {
    const { roots } = yield* cliPlatform;
    const { catalog, cliRows } = TEXRA_SETTINGS;
    // Named as `.texra/config.json` spells them.
    const settings = Object.fromEntries(
      yield* Effect.forEach(cliRows, (entry) =>
        Effect.map(Settings.get(roots, entry), (value) => [
          catalog.storedKey(entry.key),
          value,
        ]),
      ),
    );
    yield* emitCliResult(
      cliResult(
        'config',
        { settings },
        Object.entries(settings)
          .map(([key, value]) => `${key}: ${formatConfigValue(value)}`)
          .join('\n'),
      ),
    );
  }),
};

const configEdit = {
  config: {},
  // The terminal check is the builder's, above the program: it refuses
  // before the command's runtime is built.
  run: (context: CliContext) => {
    if (interactiveTerminalFailure(context) !== undefined) {
      throw new CliUsageError({
        message:
          'Interactive configuration requires a terminal. Use `texra config show` in scripts.',
      });
    }
    return Effect.gen(function* () {
      const services = yield* cliPlatform;
      // The config TUI's module is loaded lazily, so a headless `config show`
      // in the same process never pays for Ink. The TUI itself is part of
      // this program rather than a second run past a Promise edge: its Ink
      // mount is acquire/use/release-scoped, so the fiber that runs it is the
      // one that tears it down.
      const { runConfigTui } = yield* Effect.promise(
        () => import('../config/runConfigTui'),
      );
      yield* runConfigTui({
        roots: services.roots,
        runtime: services.runtime,
        colorEnabled: context.stdoutColorEnabled,
        onError: writeErrorStderr,
      });
    });
  },
};

// `texra config` on its own opens the view where `texra config edit` would
// and shows the configuration otherwise: one terminal test for both, so
// the bare command never routes to a view that then refuses.
export const configCommand = cliCommand('config', {
  description: 'Inspect and change TeXRA configuration',
  onHeadlessFlags: configShow.run,
  config: {},
  run: (context: CliContext) =>
    interactiveTerminalFailure(context) === undefined
      ? configEdit.run(context)
      : configShow.run(),
}).pipe(
  Command.withSubcommands([
    cliCommand('edit', {
      description: 'Open the interactive configuration view',
      onHeadlessFlags: () => {
        throw new CliUsageError({
          message:
            'texra config edit does not accept headless flags. Use `texra config show` in scripts.',
        });
      },
      ...configEdit,
    }),
    cliCommand('show', {
      description: 'Show effective CLI configuration',
      ...configShow,
    }),
  ]),
);
