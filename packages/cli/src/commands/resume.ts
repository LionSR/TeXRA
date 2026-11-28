import { Argument } from 'effect/cli';

import { requireTaskId } from '../runtime/history';
import { runResumeCommand } from './resumeRun';

import {
  boolFlag,
  cliCommand,
  SKILL_SOURCES_CONFIG,
} from './_helpers/cliCommand';

// Resume is dual-mode, so it takes the full run flag set: a tool-use task
// reopens the interactive chat, while a program run resumes headless like
// `texra run`.
export const resumeCommand = cliCommand('resume', {
  description: 'Continue a stored task where it stopped',
  config: {
    ...SKILL_SOURCES_CONFIG,
    id: Argument.String('id').pipe(
      Argument.withDescription('Task id from `texra history list`'),
    ),
    fork: boolFlag(
      'fork',
      'Continue a new task holding this conversation, leaving it unchanged',
    ),
  },
  // A conversation continues in the service: the platform starts it.
  platform: { startsService: true },
  run: (context, input) =>
    runResumeCommand(context, requireTaskId(input.id), input.fork),
});
