import { Cause, Effect } from 'effect';

import { toErrorMessage } from '@texra-ai/worldline/schemas';

import { setTransientNotice } from '../state/cliState';
import { appendLocalErrorTranscript } from '../state/transcript';
import type { SlashCommandContext } from './handlers/slashContext';
import {
  appendSlashCommandEcho,
  openRegisteredCliSlashForm,
} from './slashForms';
import { parseSlashInput } from './slashRegistry';
import type { ProcessServices } from '@texra-ai/worldline/host';

export const handleTuiSlashCommand = Effect.fn('handleTuiSlashCommand')(
  function* (
    line: string,
    context: SlashCommandContext,
  ): Effect.fn.Return<boolean, Error, ProcessServices> {
    const { commands } = context;
    const echo = (): void => appendSlashCommandEcho(commands, line);
    const redactedIntent = commands.findRedacted(line);
    const parsed = parseSlashInput(line);
    if (!parsed) {
      if (!redactedIntent) return false;
      setTransientNotice(
        `For safety, /${redactedIntent.name} accepts credentials only through its masked form.`,
      );
      openRegisteredCliSlashForm(redactedIntent, echo);
      return true;
    }

    const rest = parsed.remainder.trim();
    const registered = commands.find(parsed.name) ?? redactedIntent;
    if (registered) {
      const { handler } = registered;
      if (
        handler === undefined ||
        (registered.formComponent !== undefined && !rest)
      ) {
        openRegisteredCliSlashForm(registered, echo);
        return true;
      }
      if (registered.echo) echo();
      // A failure and a throw alike reach the transcript, under the line they
      // answer. An interruption is the chat closing.
      yield* Effect.suspend(() => handler(rest, context)).pipe(
        Effect.catchCauseIf(
          (cause) => !Cause.hasInterruptsOnly(cause),
          (cause) =>
            Effect.sync(() => {
              if (!registered.echo) echo();
              appendLocalErrorTranscript(toErrorMessage(cause));
            }),
        ),
      );
      return true;
    }

    const suggestion = commands.suggest(parsed.name.toLowerCase());
    const didYouMean = suggestion ? ` Did you mean /${suggestion.name}?` : '';
    setTransientNotice(
      commands.shouldRedact(line)
        ? 'Unknown command with protected input. Type /help to list commands.'
        : `Unknown command: /${parsed.name}.${didYouMean} Type /help to list commands.`,
    );
    return true;
  },
);
