// The settings view's channel: each `rpc` message of `SettingsRpcs` is carried
// by one command of the window's command channel, the same one both ways.
import { Schema } from 'effect';

import {
  SettingsClientEnvelopeSchema,
  SettingsServerEnvelopeSchema,
} from '@texra/shared/settingsView/settingsViewMessages';

export const DESKTOP_SETTINGS_COMMAND = 'desktop:settings';

/** Renderer to main, naming the project whose settings the view shows: a
 *  click made as the window switches projects never reaches the next one. */
export const DesktopSettingsRequestSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_SETTINGS_COMMAND),
  session: Schema.String,
  ...SettingsClientEnvelopeSchema.fields,
});

/** Main to renderer. */
export const DesktopSettingsAnswerSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_SETTINGS_COMMAND),
  ...SettingsServerEnvelopeSchema.fields,
});
