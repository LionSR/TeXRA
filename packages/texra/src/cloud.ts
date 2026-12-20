// Third-party imports
import { Effect, Schema } from 'effect';

// Local imports - anonymous usage identity
import { AppState, Settings } from '@texra-ai/worldline/plugins';
import type { StateKey } from '@texra-ai/worldline/schemas';

/** Each function takes its own identity. Slack never sends a usage ID. */
export const CLOUD_FUNCTIONS = 'https://remote.texra.ai/functions/v1';

/** The random anonymous telemetry install ID, a UUIDv4; deleting the key
 *  resets it. */
const INSTALL_ID_KEY = {
  key: 'telemetry.installId',
  schema: Schema.String.check(Schema.isUUID(4), Schema.isLowercased()),
} as const satisfies StateKey<string>;

/**
 * The random anonymous install ID: a UUIDv4 made once in global app state,
 * never derived from the machine, the user or a login. A stored value that
 * is not a UUIDv4 is replaced. Users reset it by deleting the state key.
 */
export const readOrCreateInstallId = Effect.fn('UsageLogService.installId')(
  function* () {
    const state = yield* AppState;
    return yield* Settings.stateOrCreate(state, INSTALL_ID_KEY, () =>
      crypto.randomUUID(),
    );
  },
);
