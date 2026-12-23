/**
 * No-op AgentTrace for suites whose code under test takes a trace they do
 * not assert on.
 */
import { Effect } from 'effect';

import { agentTrace } from '@shared/session/agentTrace';

export const noopTrace = agentTrace(() => Effect.void);
