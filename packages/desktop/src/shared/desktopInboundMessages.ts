// Everything the renderer posts to the main process on the window's command
// channel: the mirror of `desktopOutboundMessages.ts`. The renderer's
// `postToMain` takes a member and the main process decodes the union once,
// so a request added here without its route in the main process fails to
// compile.

import { Schema } from 'effect';

import { DESKTOP_MAIN_COMMANDS } from './desktopCommandSurface.js';
import {
  DESKTOP_LOG_COMMANDS,
  DesktopFollowLogMessageSchema,
} from './desktopLogMessages.js';
import {
  DESKTOP_PROJECT_COMMANDS,
  DesktopCloseProjectMessageSchema,
  DesktopOpenRecentProjectMessageSchema,
  DesktopSelectProjectMessageSchema,
} from './desktopProjectMessages.js';
import { DesktopAnswerPromptMessageSchema } from './desktopPromptMessages.js';
import { DesktopSettingsRequestSchema } from './desktopSettingsMessages.js';
import {
  DesktopOpenLinkMessageSchema,
  DesktopSetThemeMessageSchema,
  DesktopSetUpdateModeMessageSchema,
} from './desktopShellMessages.js';
import { SlackCommand } from './desktopSlackMessages.js';
import { DesktopWorkspaceInboundMessageSchema } from './desktopWorkspaceMessages.js';

export const DesktopRequestSchema = Schema.Union([
  // The requests that carry only their name.
  Schema.Struct({
    command: Schema.Literals([
      DESKTOP_PROJECT_COMMANDS.REQUEST_PROJECTS,
      DESKTOP_PROJECT_COMMANDS.OPEN_BOT,
      DESKTOP_LOG_COMMANDS.REQUEST_LOG,
      DESKTOP_LOG_COMMANDS.COPY_LOG,
      DESKTOP_LOG_COMMANDS.EXPORT_LOG,
      ...DESKTOP_MAIN_COMMANDS,
    ]),
  }),
  DesktopSelectProjectMessageSchema,
  DesktopCloseProjectMessageSchema,
  DesktopOpenRecentProjectMessageSchema,
  DesktopFollowLogMessageSchema,
  DesktopAnswerPromptMessageSchema,
  DesktopSettingsRequestSchema,
  SlackCommand,
  DesktopOpenLinkMessageSchema,
  DesktopSetThemeMessageSchema,
  DesktopSetUpdateModeMessageSchema,
  DesktopWorkspaceInboundMessageSchema,
]);
