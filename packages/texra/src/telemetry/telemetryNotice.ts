import { Effect, Schema } from 'effect';
import {
  decodingDefault,
  toErrorMessage,
  type StateKey,
} from '@texra-ai/worldline/schemas';

import {
  Settings,
  AppState,
  type ConfigProvider,
} from '@texra-ai/worldline/plugins';
import {
  TELEMETRY_ENABLED_SETTING,
  USAGE_LOGGING_SENDS,
} from '@texra/shared/settings/texraSettings';

import {
  HostTelemetrySwitch,
  USAGE_LOGGING_ENV_OPT_OUT,
  usageLoggingOptOut,
} from './UsageLogService';

/**
 * How to turn usage logging off, for the first-run notice and `texra
 * doctor`: the config line as the file stores it, or an opt-out variable.
 * It names no file, since the stores decide where the config is read from.
 */
export const usageLoggingTurnOff = (catalog: ConfigProvider['catalog']) =>
  `Turn it off with "${catalog.storedKey(TELEMETRY_ENABLED_SETTING.key)}": false, ${USAGE_LOGGING_ENV_OPT_OUT}.`;

/** Set once the first-run telemetry notice has been shown on this machine. */
const NOTICE_SHOWN_KEY = {
  key: 'telemetry.noticeShown',
  schema: decodingDefault(Schema.Boolean, false),
} as const satisfies StateKey<boolean>;

/**
 * The first-run notice, or null. It is due once per machine while telemetry
 * is on: the flag is one global app-state row all three hosts share, marked
 * shown as it is returned so exactly one host prints it.
 * An opted-out user, or one whose host switch is off, is not told about
 * something that is not sent.
 */
export const telemetryNoticeIfDue = Effect.fn('telemetryNoticeIfDue')(
  function* (config: ConfigProvider) {
    if (!(yield* HostTelemetrySwitch)()) return null;
    if ((yield* usageLoggingOptOut(config)) !== null) return null;
    const state = yield* AppState;
    if (yield* Settings.state(state, NOTICE_SHOWN_KEY)) return null;
    yield* Settings.setState(state, NOTICE_SHOWN_KEY, true);
    return `${USAGE_LOGGING_SENDS} ${usageLoggingTurnOff(config.catalog)} The agent field names only a program TeXRA ships; a chat sends none. The "Usage logging" section of the configuration guide on texra.ai shows how to reset the ID.`;
  },
  // A store failure must not stop a host starting; say so and show nothing.
  Effect.catch((error) =>
    Effect.logWarning(
      `Could not record the telemetry notice: ${toErrorMessage(error)}`,
    ).pipe(Effect.as(null)),
  ),
);
