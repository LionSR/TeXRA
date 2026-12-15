/** Run history derived from committed session events. */
import { Effect } from 'effect';

import { withLogChannel } from '@logger/effectLog';
import { isAgentRunRecord, type RunId } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  LISTED_RUN_FIELDS,
  requireRun,
  runFields,
  type AgentRunListingEntry,
} from '@shared/session/sessionView';
import { continuationOf } from './continuation';

/** The runs a person started, newest first. The view has already read
 *  each run's configuration, lifecycle and plugin facts. */
export const listRuns = Effect.fn('listRuns')(function* () {
  const view = yield* SessionViewAccess;
  yield* view.latest;
  // Read each run and its record together before logging can yield.
  const current = view.current();
  const entries: AgentRunListingEntry[] = [];
  const corrupt: RunId[] = [];
  for (const id of current.order) {
    const run = requireRun(current, id);
    const { identity } = run;
    if (identity.kind !== 'agent') continue;
    const facts = view.record(id);
    const config = facts?.config;
    if (!facts || !config || !isAgentRunRecord(config)) {
      corrupt.push(id);
      continue;
    }
    const continuation = continuationOf(facts);
    entries.push({
      ...runFields(run, LISTED_RUN_FIELDS),
      identity,
      agentLabel: config.label,
      model: config.model,
      continuation:
        continuation.kind === 'checkpoint'
          ? { kind: 'continues' }
          : continuation.kind === 'finished'
            ? { kind: 'finished' }
            : { kind: 'blocked', cause: continuation.cause },
    });
  }
  for (const id of corrupt)
    yield* Effect.logWarning(
      `Skipping corrupt run ${id}: agent run without an AgentConfig`,
    ).pipe(withLogChannel('RunListing'));
  return entries;
});
