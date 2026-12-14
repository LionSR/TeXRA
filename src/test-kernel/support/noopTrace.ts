/**
 * No-op AgentTrace for suites whose code under test takes a trace they do
 * not assert on.
 */
import type { AgentTrace } from '@agent/trace/AgentTrace';
import { TraceEmitter } from '@agent/trace/TraceEmitter';

const NOOP: () => void = () => undefined;

export const noopTrace: AgentTrace = {
  emit: NOOP,

  debug: NOOP,
  info: NOOP,
  warn: NOOP,
  error: NOOP,
  output: NOOP,

  openStream: () => ({ append: NOOP, end: NOOP }),
  // Through `emit`, so a suite that spreads this trace and replaces `emit`
  // sees the card's events.
  openToolCard(log) {
    return new TraceEmitter((event) => this.emit(event)).openToolCard(log);
  },
};
