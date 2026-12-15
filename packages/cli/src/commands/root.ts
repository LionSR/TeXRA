// Third-party imports
import { Effect, Option } from 'effect';
import { Argument, CliError, Command, Completions } from 'effect/cli';

// Local imports - app
import { TEXRA_SITE_URL } from '@ui/copy/guide';

// Local imports - CLI
import {
  isInteractiveCli,
  readCliAmbientState,
  readCliArgv,
} from '../runtime/platform/cliContext';
import { writeTextStdout } from '../runtime/platform/logSinks';
import { bashCompletion } from './completion/completionBash';
import {
  CLI_COMPLETION_SHELLS,
  collectCommands,
  type CliCompletionShell,
  type CompletionCommand,
} from './completion/completionCommandTree';
import { fishCompletion } from './completion/completionFish';
import { zshCompletion } from './completion/completionZsh';

import {
  APPROVAL_POLICY_CONFIG,
  CLI_GLOBAL_FLAG_DESCRIPTORS,
  CLI_GLOBAL_FLAGS,
  readCliGlobalArgs,
  runCliCommandLine,
  selectCliCommand,
  SKILL_SOURCES_CONFIG,
} from './_helpers/cliCommand';

import { authCommand } from './auth';
import { chatCommand, chatOptions } from './chat';
import { cloneCommand } from './clone';
import { configCommand } from './config';
import { doctorCommand } from './doctor';
import { historyCommand } from './history';
import { initCommand } from './init';
import { installGithubActionCommand } from './installGithubAction';
import { modelsCommand } from './models';
import { pluginCommand } from './plugin';
import { resumeCommand } from './resume';
import { serveCommand, serviceCommand } from './service';
import { setupCommand } from './setup';
import { SUBSCRIPTION_LOGIN_COMMANDS } from '../runtime/models/subscriptionLogin';
import { skillsCommand } from './skills';
import { tasksCommand } from './tasks';
import { versionCommand } from './version';
import { headlessRunCommand } from './run';

const EXAMPLES = [
  ['texra', 'start an interactive chat session'],
  ['texra setup', 'choose ChatGPT or add a key (guided)'],
  ...SUBSCRIPTION_LOGIN_COMMANDS.map(
    ({ command, description }) => [command, description] as const,
  ),
  [
    'texra clone <project> ./project',
    'clone an Overleaf or ShareLaTeX project',
  ],
  [
    'texra run <program> --input file.tex --instruction "<text>"',
    'run a program headless',
  ],
  ['texra tasks list', "list every project's tasks"],
  [
    'texra tasks attach <id>',
    'follow a task live, whichever window started it',
  ],
  [
    'texra plugin install github.com/<owner>/<repo>',
    'install a Claude Code or Codex plugin for its skills',
  ],
  ['texra init', 'save project defaults to .texra/config.json'],
  [
    'texra install-github-action',
    'add the TeXRA code-review workflow and open a PR',
  ],
  ['texra doctor', 'check your environment and configuration'],
] as const;

const COMPLETION_SCRIPT: Record<
  CliCompletionShell,
  (commands: readonly CompletionCommand[]) => string
> = { bash: bashCompletion, zsh: zshCompletion, fish: fishCompletion };

const completionCommand = Command.make(
  'completion',
  {
    shell: Argument.Literals('shell', CLI_COMPLETION_SHELLS).pipe(
      Argument.withDescription('Shell name: bash, zsh, or fish'),
    ),
  },
  ({ shell }): Effect.Effect<void> =>
    Effect.sync(() =>
      writeTextStdout(COMPLETION_SCRIPT[shell](collectCommands(rootCommand))),
    ),
).pipe(Command.withDescription('Print shell completion script'));

/** The root's own flags: what bare `texra` passes to the chat it starts. */
const ROOT_CONFIG = { ...SKILL_SOURCES_CONFIG, ...APPROVAL_POLICY_CONFIG };

/**
 * Bare `texra`: an interactive chat where `texra chat` would run, the root
 * help otherwise.
 */
const startChatOrHelp = Effect.fn('startChatOrHelp')(function* (
  input: Command.Command.Config.Infer<typeof ROOT_CONFIG>,
) {
  const globalArgs = yield* readCliGlobalArgs(input);
  if (!isInteractiveCli(globalArgs, readCliAmbientState())) {
    return yield* new CliError.ShowHelp({ commandPath: ['texra'], errors: [] });
  }
  return yield* selectCliCommand(
    'chat',
    chatOptions,
  )({ ...input, model: Option.none() });
});

const rootCommand = Command.make('texra', ROOT_CONFIG, startChatOrHelp).pipe(
  Command.withDescription(
    `TeXRA CLI — your AI theorist in the terminal. Learn more: ${TEXRA_SITE_URL}`,
  ),
  Command.withSubcommands([
    chatCommand,
    cloneCommand,
    headlessRunCommand,
    resumeCommand,
    setupCommand,
    serveCommand,
    serviceCommand,
    tasksCommand,
    initCommand,
    configCommand,
    installGithubActionCommand,
    historyCommand,
    skillsCommand,
    pluginCommand,
    modelsCommand,
    authCommand,
    doctorCommand,
    completionCommand,
    versionCommand,
  ]),
  Command.withGlobalFlags(CLI_GLOBAL_FLAGS),
  Command.withExamples(
    EXAMPLES.map(([command, description]) => ({ command, description })),
  ),
);

/** Every flag that takes a value ahead of a command name: the global ones
 *  and the root's own (`--source`, `--approval-policy`). */
const ROOT_VALUE_FLAGS: ReadonlySet<string> = new Set(
  [
    ...CLI_GLOBAL_FLAG_DESCRIPTORS,
    ...Completions.fromCommand(rootCommand).flags,
  ]
    .filter((flag) => flag.type._tag !== 'Boolean')
    .flatMap((flag) => [
      `--${flag.name}`,
      ...flag.aliases.map((alias) => `-${alias}`),
    ]),
);

/**
 * The root's shortcuts, ahead of any command name: `-v` and `--version` are
 * `texra version`, `--resume <id>` is `texra resume <id>`.
 */
function expandRootShortcuts(argv: readonly string[]): readonly string[] {
  // An index loop: a flag's value is skipped with its flag.
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    // A command name or the end of options: no shortcut after it.
    if (arg === undefined || arg === '--' || !arg.startsWith('-')) return argv;
    const before = argv.slice(0, index);
    const after = argv.slice(index + 1);
    if (arg === '-v' || arg === '--version')
      return [...before, 'version', ...after];
    if (arg === '--resume') return [...before, 'resume', ...after];
    if (arg.startsWith('--resume=')) {
      return [...before, 'resume', arg.slice('--resume='.length), ...after];
    }
    if (ROOT_VALUE_FLAGS.has(arg)) index += 1;
  }
  return argv;
}

/** The `texra` binary's one invocation; the exit code is its answer. */
export function runCli(
  argv: readonly string[] = readCliArgv(),
): Promise<{ exitCode: number }> {
  return runCliCommandLine(rootCommand, expandRootShortcuts(argv));
}
