/** Run history derived from committed session events. */
import { Effect, Schema, Struct } from 'effect';

import { withLogChannel } from '@logger/effectLog';
import { type RunId } from '@shared/schemas';
import { isEndedOneShot } from '@shared/session/runActions';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  LISTED_RUN_FIELDS,
  type AgentRunListingEntry,
  AgentRunQuerySchema,
  type AgentRunQuery,
  takeAgentRuns,
} from '@shared/session/sessionView';
import { continuationOf } from './continuation';

/** The runs a person started, newest first. The view has already read
 *  each run's configuration, lifecycle and plugin facts. */
export const listRuns = Effect.fn('listRuns')(function* (
  query: AgentRunQuery = {},
) {
  const { prefix = '', limit } =
    yield* Schema.decodeUnknownEffect(AgentRunQuerySchema)(query);
  const view = yield* SessionViewAccess;
  // Wait for replay. Read the order, records and selected summaries
  // together before logging can yield to another commit.
  yield* view.latest;
  const corrupt: RunId[] = [];
  function* matches() {
    for (const id of view.reader.current().listing.order) {
      if (!id.startsWith(prefix)) continue;
      const facts = view.record(id) ?? null;
      const identity = facts?.start?.identity;
      if (identity?.kind !== 'agent') continue;
      const { config, failed } = continuationOf(facts);
      if (!config) {
        corrupt.push(id);
        continue;
      }
      const run = view.run(id);
      if (!run) throw new Error(`Listed record ${id} has no summary`);
      const continuation: AgentRunListingEntry['continuation'] =
        failed === undefined
          ? { kind: isEndedOneShot(run) ? 'finished' : 'continues' }
          : failed.kind === 'finished'
            ? { kind: 'finished' }
            : { kind: 'blocked', cause: failed.cause };
      yield { run, identity, config, continuation };
    }
  }
  const entries = Array.from(
    takeAgentRuns(matches(), limit),
    ({ run, identity, config, continuation }) => ({
      ...Struct.pick(run, LISTED_RUN_FIELDS),
      identity,
      agentLabel: config.label,
      model: config.model,
      continuation,
    }),
  );
  for (const id of corrupt)
    yield* Effect.logWarning(
      `Skipping corrupt run ${id}: agent run without an AgentConfig`,
    ).pipe(withLogChannel('RunListing'));
  return entries;
});
