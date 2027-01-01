// Wire contract for a project's terminals, and the notice that its files
// changed. Each message names, as `session`, the project it belongs to.

import { Schema } from 'effect';
import { PositiveIntSchema } from '@texra-ai/worldline/schemas';

export const DESKTOP_WORKSPACE_COMMANDS = Object.freeze({
  FILES_CHANGED: 'desktop:workspace:filesChanged',
  TERMINAL_START: 'desktop:terminal:start',
  TERMINAL_INPUT: 'desktop:terminal:input',
  TERMINAL_RESIZE: 'desktop:terminal:resize',
  TERMINAL_CLOSE: 'desktop:terminal:close',
  TERMINAL_DATA: 'desktop:terminal:data',
  TERMINAL_EXIT: 'desktop:terminal:exit',
  TERMINAL_ERROR: 'desktop:terminal:error',
  TERMINAL_OPEN_COMMAND: 'desktop:terminal:openCommand',
} as const);

const message = <C extends string, F extends Schema.Struct.Fields>(
  command: C,
  fields: F,
) =>
  Schema.Struct({
    session: Schema.String,
    command: Schema.Literal(command),
    ...fields,
  });
const TERMINAL = { sessionId: Schema.String };
const GRID = { cols: PositiveIntSchema, rows: PositiveIntSchema };

/** A request to a project's terminals. */
export const DesktopWorkspaceInboundMessageSchema = Schema.Union([
  message(DESKTOP_WORKSPACE_COMMANDS.TERMINAL_START, { ...TERMINAL, ...GRID }),
  message(DESKTOP_WORKSPACE_COMMANDS.TERMINAL_INPUT, {
    ...TERMINAL,
    data: Schema.String,
  }),
  message(DESKTOP_WORKSPACE_COMMANDS.TERMINAL_RESIZE, { ...TERMINAL, ...GRID }),
  message(DESKTOP_WORKSPACE_COMMANDS.TERMINAL_CLOSE, TERMINAL),
]);

export const DesktopWorkspaceOutboundMessageSchema = Schema.Union([
  // Something outside the editor wrote into the project, so the file tree
  // lists it again. It carries no paths: the tree re-lists anyway.
  message(DESKTOP_WORKSPACE_COMMANDS.FILES_CHANGED, {}),
  message(DESKTOP_WORKSPACE_COMMANDS.TERMINAL_DATA, {
    ...TERMINAL,
    data: Schema.String,
  }),
  message(DESKTOP_WORKSPACE_COMMANDS.TERMINAL_EXIT, {
    ...TERMINAL,
    exitCode: Schema.Int,
  }),
  message(DESKTOP_WORKSPACE_COMMANDS.TERMINAL_ERROR, {
    ...TERMINAL,
    message: Schema.String,
  }),
  message(DESKTOP_WORKSPACE_COMMANDS.TERMINAL_OPEN_COMMAND, {
    initialCommand: Schema.NonEmptyString,
  }),
]);

export type DesktopWorkspaceInboundMessage =
  typeof DesktopWorkspaceInboundMessageSchema.Type;

/** Each message of a union before the project adds its `session`. */
type WithoutSession<M> = M extends unknown ? Omit<M, 'session'> : never;
export type DesktopWorkspaceRequest =
  WithoutSession<DesktopWorkspaceInboundMessage>;
export type DesktopWorkspaceReply = WithoutSession<
  typeof DesktopWorkspaceOutboundMessageSchema.Type
>;
