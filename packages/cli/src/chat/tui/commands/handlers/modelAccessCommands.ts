import { Effect } from 'effect';

import type { ConfigProvider } from '@texra-ai/worldline/plugins';

import { loadCliDetailedAccountStatusLines } from '@cli/chat/tui/apiStatus';
import { type CliModelAccessSelection } from '@cli/runtime/models/modelAccessRoute';
import { updateCliModelAccess } from '@cli/chat/tui/modelAccessSelection';

import {
  type SlashCommandOutput,
  type SlashCommandContext,
  transcriptSlashCommandOutput,
} from './slashContext';

/** Where the terminal shows a coding plan's switch, for the tip a saved
 *  key reports (`commitProviderKey`). */
export const CLI_PLAN_SWITCH_PLACE = '`/login` or `/config`';

/**
 * Apply one model-access choice. Cancellation is the caller interrupting this
 * program: the sign-in it drives stops where it stands, so there is no
 * separate abort channel.
 */
export const applyCliModelAccessSelection = Effect.fn(
  'applyCliModelAccessSelection',
)(function* (
  selection: CliModelAccessSelection,
  context: SlashCommandContext,
  output: SlashCommandOutput,
) {
  output.appendOutcome(
    yield* updateCliModelAccess(
      context.cliContext.config,
      context.cliContext,
      selection,
      output.writeProgress,
    ),
  );
});

/** `/login status`: every sign-in, route preference, and quota in one list. */
export const showCliAccountStatus = Effect.fn('showCliAccountStatus')(
  function* (config: ConfigProvider) {
    const lines = yield* loadCliDetailedAccountStatusLines(config);
    transcriptSlashCommandOutput.appendOutcome(lines.join('\n'));
  },
);
