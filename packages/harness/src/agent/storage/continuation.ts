import { continuesFromRows } from '@shared/session/runActions';
import type { RunRows } from '@shared/session/runRowsShape';

/** A conversation can resume even after failure or cancellation. A finished
 * program runs again instead. A missing plugin must be loaded before its
 * facts can be used. The configuration remains readable in either case. */
export function continuationOf(facts: RunRows | null) {
  const record = facts?.launch?.config;
  const config = record && 'label' in record ? record : null;
  const start = facts?.start;
  if (!start || !config)
    return {
      config: null,
      failed: { kind: 'missing', record: start ? 'configuration' : 'run' },
    } as const;
  if (
    !continuesFromRows({
      ended: facts.end !== null,
      program: config.program,
      identity: start.identity,
      takesFollowUps: start.takesFollowUps,
    })
  )
    return { config, failed: { kind: 'finished' } } as const;
  for (const { plugin, unavailable } of Object.values(facts.facts))
    if (unavailable !== undefined)
      return {
        config,
        failed: { kind: 'pluginUnavailable', plugin, cause: unavailable },
      } as const;
  return { config, start, failed: undefined } as const;
}
