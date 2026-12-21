// Third-party imports
import { Schema } from 'effect';

// Local imports - shared relay contract
import { SlackAccount } from '@cloud/slack';
import { SelectedRunSchema } from '@texra-ai/worldline/schemas';

/** The browser link carries a challenge. The verifier stays in the main process. */
export const SlackPage = Schema.Struct({
  command: Schema.Literal('desktop:slack:state'),
  signInUrl: Schema.NullOr(Schema.NonEmptyString),
  connection: Schema.NullOr(SlackAccount),
  threads: Schema.Array(
    Schema.Struct({
      run: SelectedRunSchema,
      direct: Schema.Boolean,
      channelName: Schema.optional(Schema.NonEmptyString),
    }),
  ),
});

export const SlackCommand = Schema.Union([
  Schema.Struct({
    command: Schema.Literal('desktop:slack'),
    action: Schema.Literals(['read', 'connect', 'disconnect', 'cancel']),
  }),
  Schema.Struct({
    command: Schema.Literal('desktop:slack'),
    action: Schema.Literal('open'),
    run: SelectedRunSchema,
  }),
]);
