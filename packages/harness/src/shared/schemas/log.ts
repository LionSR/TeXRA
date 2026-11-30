import { Schema } from 'effect';

export const LOG_LEVELS = {
  ERROR: 'error',
  WARN: 'warn',
  INFO: 'info',
  DEBUG: 'debug',
} as const;

export const LogLevelSchema = Schema.Enum(LOG_LEVELS);
export type LogLevel = typeof LogLevelSchema.Type;

export const MESSAGE_TYPES = {
  THINKING: 'thinking',
  TOOL_USE: 'toolUse',
  WEB_SEARCH: 'webSearch',
  MODEL_RESPONSE: 'modelResponse',
  USER_MESSAGE: 'userMessage',
  PROGRESS_STATUS: 'progressStatus',
  CONTEXT_COMPACTION_ACTIVITY: 'contextCompactionActivity',
  ERROR: 'error',
  CONTEXT_MANAGEMENT: 'contextManagement',
  DEFAULT: 'default',
} as const;

export const MessageTypeSchema = Schema.Enum(MESSAGE_TYPES);

export type MessageType = typeof MessageTypeSchema.Type;

/** The message types a `log` row carries: every one but a tool card's,
 *  which is its call's `tool.start` and `tool.end`. */
const { TOOL_USE: _toolCard, ...LOG_MESSAGE_TYPES } = MESSAGE_TYPES;
export const LogMessageTypeSchema = Schema.Enum(LOG_MESSAGE_TYPES);

export type LogMessageType = typeof LogMessageTypeSchema.Type;

/** The message types a stream carries: a model's thinking or its answer. */
export const StreamKindSchema = Schema.Literals([
  MESSAGE_TYPES.THINKING,
  MESSAGE_TYPES.MODEL_RESPONSE,
]);

export type StreamKind = typeof StreamKindSchema.Type;
