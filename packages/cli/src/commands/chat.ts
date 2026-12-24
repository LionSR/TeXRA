import { Effect, Option } from 'effect';

import { CliUsageError } from '../runtime/platform/cliContext';
import {
  assertExplicitModelKnown,
  cliAgent,
} from '../runtime/models/launchDefaults';
import { interactiveTerminalRejection } from '../runtime/terminal/terminalRequirements';
import { notifyCliUpdate } from '../runtime/platform/updateChecker';

import { chatSession } from './_helpers/chatSession';
import {
  AGENT_CONFIG,
  APPROVAL_POLICY_CONFIG,
  boolFlag,
  cliCommand,
  SKILL_SOURCES_CONFIG,
  modelFlag,
  type CliCommandOptions,
} from './_helpers/cliCommand';

export const chatConfig = {
  ...AGENT_CONFIG,
  bot: boolFlag(
    'bot',
    'Manage tasks and open projects from this chat. Each change requires confirmation.',
  ),
  ...SKILL_SOURCES_CONFIG,
  ...APPROVAL_POLICY_CONFIG,
  model: modelFlag('Model for the session'),
};

/** The chat, which bare `texra` also starts on an interactive terminal. */
export const chatOptions: CliCommandOptions<typeof chatConfig, Error> = {
  description: 'Start an interactive chat session (what bare `texra` runs)',
  onHeadlessFlags: 'reject',
  config: chatConfig,
  // Every chat is a client of the one service.
  platform: { startsService: true },
  // The update check is the program; the session it hands the terminal to
  // is mounted once the check has finished. An unusable terminal is refused
  // here, in the builder, before the runtime is built.
  run: (context, input) => {
    const model = Option.getOrUndefined(input.model);
    const name = Option.getOrUndefined(input.agent);
    const modelOverride =
      name === undefined ? assertExplicitModelKnown(model) : model;
    // `mode === 'headless'` already covers --print / CI / non-TTY stdin
    // (see cliContext.cliMode); stdout must also be a TTY for Ink to render,
    // and `TERM=dumb` strips the cursor controls Ink depends on.
    const terminalRejection = interactiveTerminalRejection(context, 'chat', {
      headlessMessage:
        'texra chat requires an interactive terminal (TTY stdin and stdout). For scripting or piped input, use `texra run`.',
      nonInteractiveFallback: '`texra run`',
    });
    if (terminalRejection)
      throw new CliUsageError({ message: terminalRejection });
    // An update that ran (or was cancelled) is the command's outcome: the
    // next `texra` runs the new version, so no chat mounts.
    return Effect.gen(function* () {
      const plugin = yield* cliAgent(name);
      if (input.bot && plugin?.remote)
        return yield* new CliUsageError({
          message: `${plugin.label} works away from this computer and cannot use Bot's tools. Choose another agent for --bot.`,
        });
      const agent = plugin?.launch(model);
      const code = yield* notifyCliUpdate(context);
      return code ?? chatSession({ agent, modelOverride, bot: input.bot });
    });
  },
};

export const chatCommand = cliCommand('chat', chatOptions);
