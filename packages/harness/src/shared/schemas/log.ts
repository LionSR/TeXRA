import { Schema } from 'effect';

export const LOG_LEVELS = {
  ERROR: 'error',
  WARN: 'warn',
  INFO: 'info',
  DEBUG: 'debug',
} as const;

export const LogLevelSchema = Schema.Enum(LOG_LEVELS);
/** A log entry's level. */
export type LogLevel = typeof LogLevelSchema.Type;

/** The levels a `log` row carries: a debug entry goes to the process log,
 *  never to the session store. */
const { DEBUG: _debug, ...ROW_LOG_LEVELS } = LOG_LEVELS;
export const LogRowLevelSchema = Schema.Enum(ROW_LOG_LEVELS);

/** What a trace row's message is, which decides how a transcript shows it. */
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

/** The message types a `log` row carries: every one but a tool card's,
 *  which is its call's `tool.start` and `tool.end`. */
const { TOOL_USE: _toolCard, ...LOG_MESSAGE_TYPES } = MESSAGE_TYPES;
export const LogMessageTypeSchema = Schema.Enum(LOG_MESSAGE_TYPES);

/** A message type a `log` row carries ({@link LogMessageTypeSchema}). */
export type LogMessageType = typeof LogMessageTypeSchema.Type;

/** The message types a stream carries: a model's thinking or its answer. */
export const StreamKindSchema = Schema.Literals([
  MESSAGE_TYPES.THINKING,
  MESSAGE_TYPES.MODEL_RESPONSE,
]);

/** What a stream carries: a model's thinking or its answer. */
export type StreamKind = typeof StreamKindSchema.Type;
