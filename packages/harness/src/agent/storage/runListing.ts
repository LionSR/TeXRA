/** Run history derived from committed session events. */
import { Effect, Struct } from 'effect';

import { withLogChannel } from '@logger/effectLog';
import { isAgentRunRecord } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  isUnreadable,
  LISTED_RUN_FIELDS,
  topRuns,
  type AgentRunListingEntry,
} from '@shared/session/sessionView';
import { continuationOf, deriveContinuation } from './continuation';

/** The runs a person started, newest first. The replay has already read
 *  each run's configuration, lifecycle and plugin facts. Only a run with
 *  unreadable rows needs the strict record read for its precise cause. */
export const listRuns = Effect.fn('listRuns')(function* () {
  const { view, record } = yield* (yield* SessionViewAccess).listing;
  const entries: AgentRunListingEntry[] = [];
  for (const run of topRuns(view)) {
    const { id, identity } = run;
    if (identity.kind !== 'agent') continue;
    const facts = record(id);
    const config = facts?.config;
    // Registration commits the configuration alongside the start.
    if (!facts || !config || !isAgentRunRecord(config)) {
      yield* Effect.logWarning(
        `Skipping corrupt run ${id}: agent run without an AgentConfig`,
      ).pipe(withLogChannel('RunListing'));
      continue;
    }
    const continuation = isUnreadable(run)
      ? yield* deriveContinuation(id)
      : continuationOf(facts);
    entries.push({
      ...Struct.pick(run, LISTED_RUN_FIELDS),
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
