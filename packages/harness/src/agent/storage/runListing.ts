/** Run history derived from committed session events. */
import { Effect } from 'effect';

import { withLogChannel } from '@logger/effectLog';
import { isAgentRunRecord } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  LISTED_RUN_FIELDS,
  type AgentRunListingEntry,
} from '@shared/session/sessionView';
import { continuationOf } from './continuation';

/** The runs a person started, newest first. The view has already read
 *  each run's configuration, lifecycle and plugin facts. */
export const listRuns = Effect.fn('listRuns')(function* () {
  const listing = yield* (yield* SessionViewAccess).listing;
  const entries: AgentRunListingEntry[] = [];
  for (const { run, facts } of listing) {
    const { id, identity } = run;
    if (identity.kind !== 'agent') continue;
    const config = facts?.config;
    // Registration commits the configuration alongside the start.
    if (!facts || !config || !isAgentRunRecord(config)) {
      yield* Effect.logWarning(
        `Skipping corrupt run ${id}: agent run without an AgentConfig`,
      ).pipe(withLogChannel('RunListing'));
      continue;
    }
    const continuation = continuationOf(facts);
    // cast: fromEntries preserves each listed key's value. Struct.pick
    // visits every property, including the transcript and live state.
    const summary = Object.fromEntries(
      LISTED_RUN_FIELDS.map((key) => [key, run[key]]),
    ) as Pick<typeof run, (typeof LISTED_RUN_FIELDS)[number]>;
    entries.push({
      ...summary,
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
  return entries;
});
