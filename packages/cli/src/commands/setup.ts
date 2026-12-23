import { Effect } from 'effect';
import { Command } from 'effect/cli';

import { interactiveTerminalRejection } from '../runtime/terminal/terminalRequirements';

import { chatSession } from './_helpers/chatSession';
import { cliCommand } from './_helpers/cliCommand';
import {
  SUBSCRIPTION_LOGIN_COMMANDS,
  SUBSCRIPTION_LOGIN_HINT,
} from '../runtime/models/subscriptionLogin';
import { CliUsageError, type CliContext } from '../runtime/platform/cliContext';

/** The command's program builder; the command's `run` is its only caller. */
function runSetup(context: CliContext) {
  // Refused before the runtime is built (see `cliCommand`).
  const terminalRejection = interactiveTerminalRejection(context, 'setup', {
    headlessMessage: `texra setup requires an interactive terminal (TTY stdin and stdout). For scripting, set a provider API key env var (e.g. ANTHROPIC_API_KEY) or run ${SUBSCRIPTION_LOGIN_HINT}.`,
  });
  if (terminalRejection)
    throw new CliUsageError({ message: terminalRejection });

  // The setup conversation owns the session: environment checks and the
  // first task. Same chat startup path as `texra chat`, started with the
  // setup tools and its first message. A credential is the one step no agent
  // can do for the user: without one the chat opens on its "Connect a model"
  // panel, and the first message waits for the connection.
  return Effect.succeed(chatSession({ setup: true }));
}

export const setupCommand = cliCommand('setup', {
  description: 'Guided setup: check your environment and start your first task',
  onHeadlessFlags: 'reject',
  config: {},
  // The same chat platform as `texra chat`.
  platform: { startsService: true },
  run: runSetup,
}).pipe(
  Command.withExamples([
    {
      command: 'texra setup',
      description: 'guided setup: environment checks, first task',
    },
    ...SUBSCRIPTION_LOGIN_COMMANDS,
    {
      command: 'texra auth status',
      description: 'show the signed-in accounts',
    },
  ]),
);
