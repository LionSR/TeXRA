/** Run history derived from committed session events. */
import { Effect, Schema } from 'effect';

import { withLogChannel } from '@logger/effectLog';
import { type RunId } from '@shared/schemas';
import { SessionViewAccess } from '@shared/session/runHistory';
import {
  LISTED_RUN_FIELDS,
  ProjectRunQuerySchema,
  type ProjectRunQuery,
  requireRun,
  runFields,
  type AgentRunListingEntry,
} from '@shared/session/sessionView';
import { continuationOf } from './continuation';

/** The runs a person started, newest first. The view has already read
 *  each run's configuration, lifecycle and plugin facts. */
export const listRuns = Effect.fn('listRuns')(function* (
  query: ProjectRunQuery = {},
) {
  const { prefix = '', limit } = yield* Schema.decodeUnknownEffect(
    ProjectRunQuerySchema,
  )(query);
  const view = yield* SessionViewAccess;
  yield* view.latest;
  // Read each run and its record together before logging can yield.
  const current = view.current();
  const entries: AgentRunListingEntry[] = [];
  const corrupt: RunId[] = [];
  for (const id of current.order) {
    if (entries.length === limit) break;
    if (!id.startsWith(prefix)) continue;
    const run = requireRun(current, id);
    const { identity } = run;
    if (identity.kind !== 'agent') continue;
    const facts = view.record(id) ?? null;
    const { config, failed } = continuationOf(facts);
    if (!config) {
      corrupt.push(id);
      continue;
    }
    entries.push({
      ...runFields(run, LISTED_RUN_FIELDS),
      identity,
      agentLabel: config.label,
      model: config.model,
      continuation:
        failed === undefined
          ? { kind: 'continues' }
          : failed.kind === 'finished'
            ? { kind: 'finished' }
            : { kind: 'blocked', cause: failed.cause },
    });
  }
  for (const id of corrupt)
    yield* Effect.logWarning(
      `Skipping corrupt run ${id}: agent run without an AgentConfig`,
    ).pipe(withLogChannel('RunListing'));
  return entries;
});
