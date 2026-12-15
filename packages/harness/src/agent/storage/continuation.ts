import {
  programOf,
  type AgentConfig,
  type ResumeRefusal,
} from '@shared/schemas';
import { continuesFromRows } from '@shared/session/runActions';
import type { RunRows } from '@shared/session/runRowsShape';
import { agentConfigOf } from './runOwnership';

/** A conversation can resume even after failure or cancellation. A finished
 * program runs again instead. A missing plugin must be loaded before its
 * facts can be used. The configuration remains readable in either case. */
export function continuationOf(facts: RunRows | null):
  | {
      readonly config: AgentConfig;
      readonly start: NonNullable<RunRows['start']>;
      readonly failed: undefined;
    }
  | {
      readonly config: AgentConfig | null;
      readonly failed: Extract<
        ResumeRefusal,
        { kind: 'finished' | 'pluginUnavailable' }
      >;
    } {
  const config = agentConfigOf(facts);
  const start = facts?.start;
  if (
    !facts ||
    !start ||
    !config ||
    !continuesFromRows({
      ended: facts.end !== null,
      program: programOf(config)?.name ?? null,
      identity: start.identity,
      takesFollowUps: start.takesFollowUps,
    })
  )
    return { config, failed: { kind: 'finished' } };
  for (const { plugin, unavailable } of Object.values(facts.facts))
    if (unavailable !== undefined)
      return {
        config,
        failed: { kind: 'pluginUnavailable', plugin, cause: unavailable },
      };
  return { config, start, failed: undefined };
}
