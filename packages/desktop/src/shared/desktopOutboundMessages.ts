// Every push from the main process to the renderer, which its route table
// decodes. An unknown command fails that parse; a misspelled field fails to
// compile, as every sender takes `DesktopPush`.

import { Schema } from 'effect';

import { DesktopShowDiffMessageSchema } from './desktopDiffMessages.js';
import { DesktopSetLogMessageSchema } from './desktopLogMessages.js';
import {
  DesktopProjectsMessageSchema,
  DesktopStartupMessageSchema,
} from './desktopProjectMessages.js';
import {
  DesktopPdfLoadFailedMessageSchema,
  DesktopShowPdfMessageSchema,
} from './desktopPdfMessages.js';
import { DesktopShowPromptMessageSchema } from './desktopPromptMessages.js';
import { DesktopRunCommandMessageSchema } from './desktopCommandSurface.js';
import { DesktopSettingsAnswerSchema } from './desktopSettingsMessages.js';
import {
  DesktopOpenSettingsMessageSchema,
  DesktopUpdateStatusMessageSchema,
} from './desktopShellMessages.js';
import { SlackPage } from './desktopSlackMessages.js';
import { DesktopWorkspaceOutboundMessageSchema } from './desktopWorkspaceMessages.js';

export const DesktopOutboundMessageSchema = Schema.Union([
  DesktopWorkspaceOutboundMessageSchema,
  DesktopShowDiffMessageSchema,
  DesktopShowPdfMessageSchema,
  DesktopPdfLoadFailedMessageSchema,
  DesktopShowPromptMessageSchema,
  DesktopRunCommandMessageSchema,
  DesktopOpenSettingsMessageSchema,
  DesktopUpdateStatusMessageSchema,
  DesktopSettingsAnswerSchema,
  SlackPage,
  DesktopSetLogMessageSchema,
  DesktopProjectsMessageSchema,
  DesktopStartupMessageSchema,
]);

/** What the main process may push on the renderer's one webview channel. */
export type DesktopPush = typeof DesktopOutboundMessageSchema.Type;
