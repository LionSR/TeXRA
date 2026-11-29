// Wire contract for the open projects: the main process tells the renderer
// which projects are open and which one the window shows; the renderer asks to
// show another one, or to close one. A project is named on the wire by its
// session key (the storage root the session view's `SessionView.key` carries), so
// the rail row, the frames, and the requests of one project all share it.

import { Schema } from 'effect';
import { NonNegativeIntSchema } from '@texra-ai/worldline/schemas';

export const DESKTOP_PROJECT_COMMANDS = Object.freeze({
  PROJECTS: 'desktop:projects',
  STARTUP: 'desktop:projects:startup',
  /** The renderer's first ask after it boots: which projects are open. */
  REQUEST_PROJECTS: 'desktop:projects:request',
  SELECT_PROJECT: 'desktop:projects:select',
  CLOSE_PROJECT: 'desktop:projects:close',
  /** Reopen a folder from the recent list the last projects message sent. */
  OPEN_RECENT: 'desktop:projects:openRecent',
} as const);

export const DesktopStartupMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_PROJECT_COMMANDS.STARTUP),
  draining: Schema.NullOr(
    Schema.Struct({
      remainingTasks: Schema.NullOr(NonNegativeIntSchema),
    }),
  ),
});

export type DesktopDrainProgress =
  (typeof DesktopStartupMessageSchema.Type)['draining'];

export const DesktopProjectsMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_PROJECT_COMMANDS.PROJECTS),
  /** The open projects' session keys, in rail order. What a rail row,
   *  switcher entry, or project chip prints for one is the `project` display
   *  record of its host snapshot, which rides the session's frames
   *  and is not repeated here; its folder stays with the main process. */
  open: Schema.Array(Schema.String),
  /** Key of the session this window shows: an open project's, or the
   *  no-workspace session's, which is never listed in `open`. */
  activeKey: Schema.String,
  /** The closed projects' folders File › Open Recent offers, the most
   *  recently closed first: the no-project screen lists them too. */
  recent: Schema.Array(Schema.String),
});

/** A folder of the recent list; the main process opens it only while the
 *  list still holds it. */
export const DesktopOpenRecentProjectMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_PROJECT_COMMANDS.OPEN_RECENT),
  root: Schema.String,
});

export const DesktopSelectProjectMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_PROJECT_COMMANDS.SELECT_PROJECT),
  key: Schema.String,
});

export const DesktopCloseProjectMessageSchema = Schema.Struct({
  command: Schema.Literal(DESKTOP_PROJECT_COMMANDS.CLOSE_PROJECT),
  key: Schema.String,
  /** Dirtiness belongs to the addressed project's editor, including when hidden. */
  hasUnsavedChanges: Schema.Boolean,
});
